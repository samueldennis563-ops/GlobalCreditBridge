import { describe, it, expect, beforeEach } from "vitest";
import { stringAsciiCV, uintCV } from "@stacks/transactions";

const ERR_INVALID_TRANSFER = 3000;
const ERR_COMPLIANCE_FAILED = 3001;
const ERR_TRANSFER_NOT_FOUND = 3002;
const ERR_NOT_ORIGINATOR = 3003;
const ERR_NOT_APPROVER = 3004;
const ERR_AMOUNT_MISMATCH = 3005;
const ERR_EXPIRED_TRANSFER = 3006;
const ERR_INSUFFICIENT_BALANCE = 3007;
const ERR_UNAUTHORIZED_ISSUER = 3008;
const ERR_INVALID_CREDIT_ID = 3009;
const ERR_TRANSFER_ALREADY_PROCESSED = 3010;
const ERR_INVALID_RECIPIENT = 3011;
const ERR_MAX_TRANSFERS_EXCEEDED = 3012;
const ERR_INVALID_FEE = 3013;
const ERR_ORACLE_FAILURE = 3014;

interface Transfer {
  creditId: string;
  from: string;
  to: string;
  amount: number;
  timestamp: number;
  expiry: number;
  status: string;
  feePaid: boolean;
  originator: string;
  approvers: string[];
}

interface Result<T> {
  ok: boolean;
  value: T;
}

class TransferManagerMock {
  state: {
    transferFee: number;
    maxTransfers: number;
    oracleContract: string | null;
    nextTransferId: number;
    transfers: Map<number, Transfer>;
    processedTransfers: Map<string, boolean>;
    transferBalances: Map<string, number>;
  } = {
    transferFee: 10,
    maxTransfers: 10000,
    oracleContract: null,
    nextTransferId: 0,
    transfers: new Map(),
    processedTransfers: new Map(),
    transferBalances: new Map(),
  };
  blockHeight: number = 0;
  caller: string = "ST1TEST";
  approvers: Set<string> = new Set(["ST1TEST"]);
  stxTransfers: Array<{ amount: number; from: string; to: string | null }> = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      transferFee: 10,
      maxTransfers: 10000,
      oracleContract: null,
      nextTransferId: 0,
      transfers: new Map(),
      processedTransfers: new Map(),
      transferBalances: new Map(),
    };
    this.blockHeight = 0;
    this.caller = "ST1TEST";
    this.approvers = new Set(["ST1TEST"]);
    this.stxTransfers = [];
  }

  setOracleContract(oracle: string): Result<boolean> {
    if (this.state.oracleContract !== null) {
      return { ok: false, value: false };
    }
    this.state.oracleContract = oracle;
    return { ok: true, value: true };
  }

  setTransferFee(newFee: number): Result<boolean> {
    if (newFee < 0) return { ok: false, value: false };
    this.state.transferFee = newFee;
    return { ok: true, value: true };
  }

  initiateTransfer(
    creditId: string,
    amount: number,
    recipient: string,
    expiry: number
  ): Result<number> {
    if (this.state.nextTransferId >= this.state.maxTransfers) return { ok: false, value: ERR_MAX_TRANSFERS_EXCEEDED };
    if (creditId.length === 0 || creditId.length > 64) return { ok: false, value: ERR_INVALID_CREDIT_ID };
    if (amount <= 0) return { ok: false, value: ERR_AMOUNT_MISMATCH };
    if (expiry <= this.blockHeight) return { ok: false, value: ERR_EXPIRED_TRANSFER };
    if (this.state.processedTransfers.has(creditId)) return { ok: false, value: ERR_TRANSFER_ALREADY_PROCESSED };
    if (!this.state.oracleContract) return { ok: false, value: ERR_ORACLE_FAILURE };

    this.stxTransfers.push({ amount: this.state.transferFee, from: this.caller, to: this.state.oracleContract });

    const id = this.state.nextTransferId;
    const transfer: Transfer = {
      creditId,
      from: this.caller,
      to: recipient,
      amount,
      timestamp: this.blockHeight,
      expiry,
      status: "pending",
      feePaid: true,
      originator: this.caller,
      approvers: [],
    };
    this.state.transfers.set(id, transfer);
    this.state.processedTransfers.set(creditId, true);
    this.state.nextTransferId++;
    return { ok: true, value: id };
  }

  getTransfer(id: number): Transfer | null {
    return this.state.transfers.get(id) || null;
  }

  approveTransfer(transferId: number, approver: string): Result<boolean> {
    const transfer = this.state.transfers.get(transferId);
    if (!transfer) return { ok: false, value: false };
    if (transfer.status !== "pending") return { ok: false, value: false };
    if (!this.approvers.has(approver)) return { ok: false, value: false };
    if (transfer.approvers.length >= 10) return { ok: false, value: false };

    const updatedTransfer: Transfer = {
      ...transfer,
      approvers: [...transfer.approvers, approver],
      status: "approved",
    };
    this.state.transfers.set(transferId, updatedTransfer);
    const balanceKey = `${transfer.from}-${transfer.to}`;
    const currentBalance = this.state.transferBalances.get(balanceKey) || 0;
    this.state.transferBalances.set(balanceKey, currentBalance + transfer.amount);
    return { ok: true, value: true };
  }

  rejectTransfer(transferId: number, reason: string): Result<boolean> {
    const transfer = this.state.transfers.get(transferId);
    if (!transfer) return { ok: false, value: false };
    if (transfer.status !== "pending") return { ok: false, value: false };
    if (!this.approvers.has(this.caller)) return { ok: false, value: false };

    const updatedTransfer: Transfer = {
      ...transfer,
      status: "rejected",
    };
    this.state.transfers.set(transferId, updatedTransfer);
    return { ok: true, value: true };
  }

  cancelTransfer(transferId: number): Result<boolean> {
    const transfer = this.state.transfers.get(transferId);
    if (!transfer) return { ok: false, value: false };
    if (transfer.originator !== this.caller) return { ok: false, value: false };
    if (transfer.status !== "pending" && transfer.status !== "rejected") return { ok: false, value: false };
    if (this.blockHeight > transfer.expiry) return { ok: false, value: false };

    const updatedTransfer: Transfer = {
      ...transfer,
      status: "cancelled",
    };
    this.state.transfers.set(transferId, updatedTransfer);
    return { ok: true, value: true };
  }

  getNextTransferId(): Result<number> {
    return { ok: true, value: this.state.nextTransferId };
  }

  checkTransferStatus(creditId: string): Result<string> {
    if (!this.state.processedTransfers.has(creditId)) return { ok: false, value: false };
    const transfer = Array.from(this.state.transfers.values()).find(t => t.creditId === creditId);
    if (!transfer) return { ok: false, value: false };
    return { ok: true, value: transfer.status };
  }

  getTransferBalance(from: string, to: string): Result<number> {
    const balanceKey = `${from}-${to}`;
    return { ok: true, value: this.state.transferBalances.get(balanceKey) || 0 };
  }
}

describe("TransferManager", () => {
  let contract: TransferManagerMock;

  beforeEach(() => {
    contract = new TransferManagerMock();
    contract.reset();
  });

  it("initiates a transfer successfully", () => {
    contract.setOracleContract("ST2ORACLE");
    const result = contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);

    const transfer = contract.getTransfer(0);
    expect(transfer?.creditId).toBe("CREDIT123");
    expect(transfer?.from).toBe("ST1TEST");
    expect(transfer?.to).toBe("ST2RECIPIENT");
    expect(transfer?.amount).toBe(1000);
    expect(transfer?.timestamp).toBe(0);
    expect(transfer?.expiry).toBe(100);
    expect(transfer?.status).toBe("pending");
    expect(transfer?.feePaid).toBe(true);
    expect(transfer?.originator).toBe("ST1TEST");
    expect(transfer?.approvers).toEqual([]);
    expect(contract.stxTransfers).toEqual([{ amount: 10, from: "ST1TEST", to: "ST2ORACLE" }]);
  });

  it("rejects initiation with invalid credit id", () => {
    contract.setOracleContract("ST2ORACLE");
    const result = contract.initiateTransfer("", 1000, "ST2RECIPIENT", 100);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_CREDIT_ID);
  });

  it("rejects initiation with zero amount", () => {
    contract.setOracleContract("ST2ORACLE");
    const result = contract.initiateTransfer("CREDIT123", 0, "ST2RECIPIENT", 100);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_AMOUNT_MISMATCH);
  });

  it("rejects initiation with expired expiry", () => {
    contract.blockHeight = 101;
    contract.setOracleContract("ST2ORACLE");
    const result = contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_EXPIRED_TRANSFER);
  });

  it("rejects initiation without oracle", () => {
    const result = contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ORACLE_FAILURE);
  });

  it("rejects initiation for already processed transfer", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    const result = contract.initiateTransfer("CREDIT123", 2000, "ST3RECIPIENT", 200);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_TRANSFER_ALREADY_PROCESSED);
  });

  it("rejects max transfers exceeded", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.state.maxTransfers = 1;
    contract.initiateTransfer("CREDIT1", 1000, "ST2RECIPIENT", 100);
    const result = contract.initiateTransfer("CREDIT2", 2000, "ST3RECIPIENT", 200);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_MAX_TRANSFERS_EXCEEDED);
  });

  it("rejects approval for non-pending transfer", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    contract.approveTransfer(0, "ST2ORACLE");
    const result = contract.approveTransfer(0, "ST2ORACLE");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("rejects approval by non-approver", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    const result = contract.approveTransfer(0, "ST3FAKE");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("rejects approval with max approvers", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    for (let i = 0; i < 10; i++) {
      contract.approveTransfer(0, "ST2ORACLE");
    }
    const result = contract.approveTransfer(0, "ST2ORACLE");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("rejects transfer for non-existent transfer", () => {
    const result = contract.approveTransfer(999, "ST2ORACLE");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("rejects a transfer successfully", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    const result = contract.rejectTransfer(0, "Invalid compliance");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);

    const transfer = contract.getTransfer(0);
    expect(transfer?.status).toBe("rejected");
  });

  it("rejects rejection for non-pending transfer", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    contract.rejectTransfer(0, "Invalid");
    const result = contract.rejectTransfer(0, "Invalid");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("rejects rejection by non-approver", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    contract.caller = "ST3FAKE";
    const result = contract.rejectTransfer(0, "Invalid");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("cancels a transfer successfully", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    const result = contract.cancelTransfer(0);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);

    const transfer = contract.getTransfer(0);
    expect(transfer?.status).toBe("cancelled");
  });

  it("rejects cancel for non-originator", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    contract.caller = "ST3FAKE";
    const result = contract.cancelTransfer(0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("rejects cancel after expiry", () => {
    contract.blockHeight = 101;
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    const result = contract.cancelTransfer(0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("returns next transfer id correctly", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    const result = contract.getNextTransferId();
    expect(result.ok).toBe(true);
    expect(result.value).toBe(1);
  });

  it("checks transfer status correctly", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    const result = contract.checkTransferStatus("CREDIT123");
    expect(result.ok).toBe(true);
    expect(result.value).toBe("pending");
  });

  it("returns zero balance for non-existent", () => {
    const result = contract.getTransferBalance("ST1TEST", "ST2RECIPIENT");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);
  });

  it("sets transfer fee successfully", () => {
    const result = contract.setTransferFee(20);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.transferFee).toBe(20);
    contract.setOracleContract("ST2ORACLE");
    contract.initiateTransfer("CREDIT123", 1000, "ST2RECIPIENT", 100);
    expect(contract.stxTransfers).toEqual([{ amount: 20, from: "ST1TEST", to: "ST2ORACLE" }]);
  });

  it("rejects negative transfer fee", () => {
    const result = contract.setTransferFee(-1);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("sets oracle contract successfully", () => {
    const result = contract.setOracleContract("ST2ORACLE");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.oracleContract).toBe("ST2ORACLE");
  });

  it("rejects setting oracle twice", () => {
    contract.setOracleContract("ST2ORACLE");
    const result = contract.setOracleContract("ST3ORACLE");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });

  it("parses transfer parameters with Clarity types", () => {
    const creditId = stringAsciiCV("CREDIT123");
    const amount = uintCV(1000);
    const expiry = uintCV(100);
    expect(creditId.value).toBe("CREDIT123");
    expect(amount.value).toEqual(BigInt(1000));
    expect(expiry.value).toEqual(BigInt(100));
  });
});