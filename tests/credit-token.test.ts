import { describe, it, expect, beforeEach } from "vitest";
import { ClarityValue, uintCV, stringAsciiCV, principalCV } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 1001;
const ERR_TRANSFER = 1002;
const ERR_MINT_LIMIT = 1003;
const ERR_BURN = 1004;
const ERR_APPROVAL = 1005;
const ERR_INVALID_AMOUNT = 1006;
const ERR_PAUSED = 1009;
const ERR_INVALID_NAME = 1010;
const ERR_INVALID_SYMBOL = 1011;
const ERR_INVALID_URI = 1012;
const ERR_INVALID_DECIMALS = 1013;
const ERR_ALREADY_PAUSED = 1014;
const ERR_NOT_PAUSED = 1015;
const ERR_INVALID_MAX_SUPPLY = 1016;
const ERR_MAX_SUPPLY_EXCEEDED = 1017;
const ERR_MINTER_ALREADY_EXISTS = 1019;
const ERR_MINTER_NOT_FOUND = 1020;

interface Minter {
  minter: string;
  mintLimit: bigint;
  minted: bigint;
}

type Result<T> = { ok: true; value: T } | { ok: false; value: number };

class CreditTokenMock {
  state: {
    tokenName: string;
    tokenSymbol: string;
    tokenDecimals: bigint;
    tokenUri: string | null;
    maxSupply: bigint;
    contractOwner: string;
    paused: boolean;
    nextMinterId: bigint;
    balances: Map<string, bigint>;
    approvals: Map<string, bigint>;
    minters: Map<bigint, Minter>;
    totalSupply: bigint;
  } = {
    tokenName: "GlobalCredit",
    tokenSymbol: "GCB",
    tokenDecimals: 18n,
    tokenUri: null,
    maxSupply: 100000000000000n,
    contractOwner: "ST1OWNER",
    paused: false,
    nextMinterId: 0n,
    balances: new Map(),
    approvals: new Map(),
    minters: new Map(),
    totalSupply: 0n,
  };
  caller: string = "ST1OWNER";

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      tokenName: "GlobalCredit",
      tokenSymbol: "GCB",
      tokenDecimals: 18n,
      tokenUri: null,
      maxSupply: 100000000000000n,
      contractOwner: "ST1OWNER",
      paused: false,
      nextMinterId: 0n,
      balances: new Map(),
      approvals: new Map(),
      minters: new Map(),
      totalSupply: 0n,
    };
    this.caller = "ST1OWNER";
  }

  getName(): Result<string> {
    return { ok: true, value: this.state.tokenName };
  }

  getSymbol(): Result<string> {
    return { ok: true, value: this.state.tokenSymbol };
  }

  getDecimals(): Result<bigint> {
    return { ok: true, value: this.state.tokenDecimals };
  }

  getBalance(account: string): Result<bigint> {
    return { ok: true, value: this.state.balances.get(account) || 0n };
  }

  getTotalSupply(): Result<bigint> {
    return { ok: true, value: this.state.totalSupply };
  }

  getTokenUri(): Result<string | null> {
    return { ok: true, value: this.state.tokenUri };
  }

  getMaxSupply(): Result<bigint> {
    return { ok: true, value: this.state.maxSupply };
  }

  getAllowance(owner: string, spender: string): Result<bigint> {
    const key = `${owner}-${spender}`;
    return { ok: true, value: this.state.approvals.get(key) || 0n };
  }

  getMinter(minterId: bigint): Minter | undefined {
    return this.state.minters.get(minterId);
  }

  isPaused(): boolean {
    return this.state.paused;
  }

  transfer(amount: bigint, sender: string, recipient: string): Result<boolean> {
    if (this.state.paused) return { ok: false, value: ERR_PAUSED };
    if (this.caller !== sender) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (amount <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    const senderBal = this.state.balances.get(sender) || 0n;
    if (senderBal < amount) return { ok: false, value: ERR_TRANSFER };
    this.state.balances.set(sender, senderBal - amount);
    const recipBal = this.state.balances.get(recipient) || 0n;
    this.state.balances.set(recipient, recipBal + amount);
    return { ok: true, value: true };
  }

  approve(spender: string, amount: bigint): Result<boolean> {
    if (this.state.paused) return { ok: false, value: ERR_PAUSED };
    if (amount <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    const key = `${this.caller}-${spender}`;
    this.state.approvals.set(key, amount);
    return { ok: true, value: true };
  }

  increaseAllowance(spender: string, amount: bigint): Result<bigint> {
    const current = this.getAllowance(this.caller, spender).value;
    const newAmount = current + amount;
    this.approve(spender, newAmount);
    return { ok: true, value: newAmount };
  }

  decreaseAllowance(spender: string, amount: bigint): Result<bigint> {
    const current = this.getAllowance(this.caller, spender).value;
    if (current < amount) return { ok: false, value: ERR_APPROVAL };
    const newAmount = current - amount;
    this.approve(spender, newAmount);
    return { ok: true, value: newAmount };
  }

  transferFrom(owner: string, recipient: string, amount: bigint): Result<boolean> {
    if (this.state.paused) return { ok: false, value: ERR_PAUSED };
    const key = `${owner}-${this.caller}`;
    const allowance = this.state.approvals.get(key) || 0n;
    if (allowance < amount) return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.approvals.set(key, allowance - amount);
    const ownerBal = this.state.balances.get(owner) || 0n;
    if (ownerBal < amount) return { ok: false, value: ERR_TRANSFER };
    this.state.balances.set(owner, ownerBal - amount);
    const recipBal = this.state.balances.get(recipient) || 0n;
    this.state.balances.set(recipient, recipBal + amount);
    return { ok: true, value: true };
  }

  mint(amount: bigint, recipient: string): Result<bigint> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.state.paused) return { ok: false, value: ERR_PAUSED };
    if (amount <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    if (this.state.totalSupply + amount > this.state.maxSupply) return { ok: false, value: ERR_MAX_SUPPLY_EXCEEDED };
    const recipBal = this.state.balances.get(recipient) || 0n;
    this.state.balances.set(recipient, recipBal + amount);
    this.state.totalSupply += amount;
    return { ok: true, value: amount };
  }

  burn(amount: bigint, sender: string): Result<bigint> {
    if (this.caller !== sender) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.state.paused) return { ok: false, value: ERR_PAUSED };
    if (amount <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    const senderBal = this.state.balances.get(sender) || 0n;
    if (senderBal < amount) return { ok: false, value: ERR_BURN };
    this.state.balances.set(sender, senderBal - amount);
    this.state.totalSupply -= amount;
    return { ok: true, value: amount };
  }

  addMinter(minter: string, mintLimit: bigint): Result<bigint> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (mintLimit <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    const id = this.state.nextMinterId;
    if (this.state.minters.has(id)) return { ok: false, value: ERR_MINTER_ALREADY_EXISTS };
    this.state.minters.set(id, { minter, mintLimit, minted: 0n });
    this.state.nextMinterId += 1n;
    return { ok: true, value: id };
  }

  removeMinter(minterId: bigint): Result<boolean> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (!this.state.minters.has(minterId)) return { ok: false, value: ERR_MINTER_NOT_FOUND };
    this.state.minters.delete(minterId);
    return { ok: true, value: true };
  }

  minterMint(minterId: bigint, amount: bigint, recipient: string): Result<bigint> {
    const minterData = this.state.minters.get(minterId);
    if (!minterData) return { ok: false, value: ERR_MINTER_NOT_FOUND };
    if (this.caller !== minterData.minter) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.state.paused) return { ok: false, value: ERR_PAUSED };
    if (amount <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    if (minterData.minted + amount > minterData.mintLimit) return { ok: false, value: ERR_MINT_LIMIT };
    if (this.state.totalSupply + amount > this.state.maxSupply) return { ok: false, value: ERR_MAX_SUPPLY_EXCEEDED };
    const recipBal = this.state.balances.get(recipient) || 0n;
    this.state.balances.set(recipient, recipBal + amount);
    this.state.totalSupply += amount;
    minterData.minted += amount;
    return { ok: true, value: amount };
  }

  setName(newName: string): Result<boolean> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (!newName || newName.length > 32) return { ok: false, value: ERR_INVALID_NAME };
    this.state.tokenName = newName;
    return { ok: true, value: true };
  }

  setSymbol(newSymbol: string): Result<boolean> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (!newSymbol || newSymbol.length > 10) return { ok: false, value: ERR_INVALID_SYMBOL };
    this.state.tokenSymbol = newSymbol;
    return { ok: true, value: true };
  }

  setDecimals(newDecimals: bigint): Result<boolean> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (newDecimals > 18n) return { ok: false, value: ERR_INVALID_DECIMALS };
    this.state.tokenDecimals = newDecimals;
    return { ok: true, value: true };
  }

  setTokenUri(newUri: string): Result<boolean> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (newUri.length > 256) return { ok: false, value: ERR_INVALID_URI };
    this.state.tokenUri = newUri;
    return { ok: true, value: true };
  }

  setMaxSupply(newMax: bigint): Result<boolean> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (newMax <= 0n || newMax < this.state.totalSupply) return { ok: false, value: ERR_INVALID_MAX_SUPPLY };
    this.state.maxSupply = newMax;
    return { ok: true, value: true };
  }

  pause(): Result<boolean> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.state.paused) return { ok: false, value: ERR_ALREADY_PAUSED };
    this.state.paused = true;
    return { ok: true, value: true };
  }

  unpause(): Result<boolean> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (!this.state.paused) return { ok: false, value: ERR_NOT_PAUSED };
    this.state.paused = false;
    return { ok: true, value: true };
  }

  transferOwnership(newOwner: string): Result<boolean> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.contractOwner = newOwner;
    return { ok: true, value: true };
  }
}

describe("CreditTokenMock", () => {
  let contract: CreditTokenMock;

  beforeEach(() => {
    contract = new CreditTokenMock();
    contract.reset();
  });

  it("gets name successfully", () => {
    const result = contract.getName();
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe("GlobalCredit");
    }
  });

  it("gets symbol successfully", () => {
    const result = contract.getSymbol();
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe("GCB");
    }
  });

  it("gets decimals successfully", () => {
    const result = contract.getDecimals();
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(18n);
    }
  });

  it("transfers successfully", () => {
    contract.state.balances.set("ST1OWNER", 100n);
    const result = contract.transfer(50n, "ST1OWNER", "ST2RECIP");
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(true);
    }
    expect(contract.getBalance("ST1OWNER").value).toBe(50n);
    expect(contract.getBalance("ST2RECIP").value).toBe(50n);
  });

  it("rejects transfer when paused", () => {
    contract.pause();
    const result = contract.transfer(50n, "ST1OWNER", "ST2RECIP");
    expect(result.ok).toBe(false);
    if (result.ok) {
      expect.fail('Expected error');
    } else {
      expect(result.value).toBe(ERR_PAUSED);
    }
  });

  it("rejects transfer with invalid amount", () => {
    const result = contract.transfer(0n, "ST1OWNER", "ST2RECIP");
    expect(result.ok).toBe(false);
    if (result.ok) {
      expect.fail('Expected error');
    } else {
      expect(result.value).toBe(ERR_INVALID_AMOUNT);
    }
  });

  it("approves successfully", () => {
    const result = contract.approve("ST3SPENDER", 100n);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(true);
    }
    expect(contract.getAllowance("ST1OWNER", "ST3SPENDER").value).toBe(100n);
  });

  it("increases allowance successfully", () => {
    contract.approve("ST3SPENDER", 100n);
    const result = contract.increaseAllowance("ST3SPENDER", 50n);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(150n);
    }
  });

  it("decreases allowance successfully", () => {
    contract.approve("ST3SPENDER", 100n);
    const result = contract.decreaseAllowance("ST3SPENDER", 50n);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(50n);
    }
  });

  it("rejects decrease allowance below zero", () => {
    contract.approve("ST3SPENDER", 100n);
    const result = contract.decreaseAllowance("ST3SPENDER", 150n);
    expect(result.ok).toBe(false);
    if (result.ok) {
      expect.fail('Expected error');
    } else {
      expect(result.value).toBe(ERR_APPROVAL);
    }
  });

  it("transfers from successfully", () => {
    contract.state.balances.set("ST4OWNER", 100n);
    contract.caller = "ST4OWNER";
    contract.approve("ST5SPENDER", 50n);
    contract.caller = "ST5SPENDER";
    const result = contract.transferFrom("ST4OWNER", "ST6RECIP", 50n);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(true);
    }
    expect(contract.getBalance("ST4OWNER").value).toBe(50n);
    expect(contract.getBalance("ST6RECIP").value).toBe(50n);
    expect(contract.getAllowance("ST4OWNER", "ST5SPENDER").value).toBe(0n);
  });

  it("mints successfully", () => {
    const result = contract.mint(100n, "ST7RECIP");
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(100n);
    }
    expect(contract.getBalance("ST7RECIP").value).toBe(100n);
    expect(contract.getTotalSupply().value).toBe(100n);
  });

  it("rejects mint over max supply", () => {
    contract.state.maxSupply = 100n;
    contract.mint(50n, "ST7RECIP");
    const result = contract.mint(60n, "ST7RECIP");
    expect(result.ok).toBe(false);
    if (result.ok) {
      expect.fail('Expected error');
    } else {
      expect(result.value).toBe(ERR_MAX_SUPPLY_EXCEEDED);
    }
  });

  it("burns successfully", () => {
    contract.mint(100n, "ST8SENDER");
    contract.caller = "ST8SENDER";
    const result = contract.burn(50n, "ST8SENDER");
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(50n);
    }
    expect(contract.getBalance("ST8SENDER").value).toBe(50n);
    expect(contract.getTotalSupply().value).toBe(50n);
  });

  it("adds minter successfully", () => {
    const result = contract.addMinter("ST9MINTER", 1000n);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(0n);
    }
    const minter = contract.getMinter(0n);
    expect(minter?.minter).toBe("ST9MINTER");
    expect(minter?.mintLimit).toBe(1000n);
    expect(minter?.minted).toBe(0n);
  });

  it("removes minter successfully", () => {
    contract.addMinter("ST9MINTER", 1000n);
    const result = contract.removeMinter(0n);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(true);
    }
    expect(contract.getMinter(0n)).toBeUndefined();
  });

  it("minter mints successfully", () => {
    contract.addMinter("ST10MINTER", 1000n);
    contract.caller = "ST10MINTER";
    const result = contract.minterMint(0n, 500n, "ST11RECIP");
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(500n);
    }
    expect(contract.getBalance("ST11RECIP").value).toBe(500n);
    expect(contract.getTotalSupply().value).toBe(500n);
    const minter = contract.getMinter(0n);
    expect(minter?.minted).toBe(500n);
  });

  it("rejects minter mint over limit", () => {
    contract.addMinter("ST10MINTER", 1000n);
    contract.caller = "ST10MINTER";
    contract.minterMint(0n, 500n, "ST11RECIP");
    const result = contract.minterMint(0n, 600n, "ST11RECIP");
    expect(result.ok).toBe(false);
    if (result.ok) {
      expect.fail('Expected error');
    } else {
      expect(result.value).toBe(ERR_MINT_LIMIT);
    }
  });

  it("sets name successfully", () => {
    const result = contract.setName("NewCredit");
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(true);
    }
    expect(contract.getName().value).toBe("NewCredit");
  });

  it("rejects invalid name", () => {
    const longName = "A".repeat(33);
    const result = contract.setName(longName);
    expect(result.ok).toBe(false);
    if (result.ok) {
      expect.fail('Expected error');
    } else {
      expect(result.value).toBe(ERR_INVALID_NAME);
    }
  });

  it("sets symbol successfully", () => {
    const result = contract.setSymbol("NGCB");
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(true);
    }
    expect(contract.getSymbol().value).toBe("NGCB");
  });

  it("sets decimals successfully", () => {
    const result = contract.setDecimals(6n);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(true);
    }
    expect(contract.getDecimals().value).toBe(6n);
  });

  it("sets token uri successfully", () => {
    const result = contract.setTokenUri("https://example.com");
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(true);
    }
    expect(contract.getTokenUri().value).toBe("https://example.com");
  });

  it("sets max supply successfully", () => {
    const result = contract.setMaxSupply(200000000000000n);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(true);
    }
    expect(contract.getMaxSupply().value).toBe(200000000000000n);
  });

  it("pauses successfully", () => {
    const result = contract.pause();
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(true);
    }
    expect(contract.isPaused()).toBe(true);
  });

  it("unpauses successfully", () => {
    contract.pause();
    const result = contract.unpause();
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(true);
    }
    expect(contract.isPaused()).toBe(false);
  });

  it("transfers ownership successfully", () => {
    const result = contract.transferOwnership("ST12NEWOWNER");
    expect(result.ok).toBe(true);
    if (!result.ok) {
      expect.fail('Expected success');
    } else {
      expect(result.value).toBe(true);
    }
    expect(contract.state.contractOwner).toBe("ST12NEWOWNER");
  });
});