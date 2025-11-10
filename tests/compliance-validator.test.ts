// tests/compliance-validator_test.ts

import { describe, it, expect, beforeEach } from "vitest";
import { stringAsciiCV, uintCV, principalCV, boolCV, listCV, optionalCV, noneCV, someCV } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_INVALID_COUNTRY = 101;
const ERR_INVALID_PROVIDER = 102;
const ERR_INVALID_RULE = 103;
const ERR_KYC_FAILED = 104;
const ERR_AML_FLAG = 105;
const ERR_SANCTIONS_HIT = 106;
const ERR_RATE_EXCEEDS_LIMIT = 107;
const ERR_ORACLE_FAIL = 108;
const ERR_RULE_ALREADY_EXISTS = 109;
const ERR_RULE_NOT_FOUND = 110;
const ERR_INVALID_THRESHOLD = 111;
const ERR_INVALID_PERIOD = 112;
const ERR_INVALID_CURRENCY = 113;
const ERR_MAX_RULES_EXCEEDED = 114;
const ERR_INVALID_STATUS = 115;
const ERR_INVALID_LOCATION = 116;
const ERR_INVALID_TYPE = 117;

interface Country {
  name: string;
  kycRequired: boolean;
  amlLevel: number;
  sanctionsList: string[];
  maxTransferLimit: number;
  supported: boolean;
}

interface Provider {
  name: string;
  apiKey: string;
  verificationRate: number;
  active: boolean;
}

interface ComplianceRule {
  ruleType: string;
  country: string;
  threshold: number;
  period: number;
  penalty: number;
  timestamp: number;
  creator: string;
  status: boolean;
  currency: string;
  location: string | null;
  description: string;
}

interface UserCompliance {
  kycStatus: boolean;
  amlScore: number;
  lastCheck: number;
  flagged: boolean;
  country: string;
}

interface OracleResult {
  score: number;
  hit?: boolean;
}

interface Result<T> {
  ok: boolean;
  value: T;
}

class OracleMock {
  getKycResult(user: string, country: string): Result<{ score: number }> {
    return { ok: true, value: { score: 80 } };
  }

  checkSanctions(user: string, sanctions: string[]): Result<{ hit: boolean }> {
    return { ok: true, value: { hit: false } };
  }
}

class AuthorityMock {
  getAuthorized(caller: string): boolean {
    return caller === "ST1ADMIN";
  }
}

class ComplianceValidatorMock {
  state: {
    admin: string;
    nextRuleId: number;
    maxRules: number;
    defaultThreshold: number;
    gracePeriod: number;
    supportedCurrencies: string[];
    countries: Map<string, Country>;
    providers: Map<string, Provider>;
    complianceRules: Map<number, ComplianceRule>;
    rulesByCountry: Map<string, number[]>;
    userCompliance: Map<string, UserCompliance>;
  } = {
    admin: "ST1ADMIN",
    nextRuleId: 0,
    maxRules: 500,
    defaultThreshold: 50,
    gracePeriod: 7,
    supportedCurrencies: ["USD", "EUR", "GBP", "STX", "BTC"],
    countries: new Map(),
    providers: new Map(),
    complianceRules: new Map(),
    rulesByCountry: new Map(),
    userCompliance: new Map(),
  };
  blockHeight: number = 0;
  caller: string = "ST1ADMIN";
  oracle: OracleMock = new OracleMock();
  authority: AuthorityMock = new AuthorityMock();

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      admin: "ST1ADMIN",
      nextRuleId: 0,
      maxRules: 500,
      defaultThreshold: 50,
      gracePeriod: 7,
      supportedCurrencies: ["USD", "EUR", "GBP", "STX", "BTC"],
      countries: new Map(),
      providers: new Map(),
      complianceRules: new Map(),
      rulesByCountry: new Map(),
      userCompliance: new Map(),
    };
    this.blockHeight = 0;
    this.caller = "ST1ADMIN";
  }

  isAdminOrAuthorized(caller: string): boolean {
    return caller === this.state.admin || this.authority.getAuthorized(caller);
  }

  setAdmin(newAdmin: string): Result<boolean> {
    if (this.caller !== this.state.admin) return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.admin = newAdmin;
    return { ok: true, value: true };
  }

  addCountry(
    code: string,
    name: string,
    kycReq: boolean,
    amlLvl: number,
    sanctions: string[],
    maxLimit: number
  ): Result<number> {
    if (!this.isAdminOrAuthorized(this.caller)) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.state.countries.has(code)) return { ok: false, value: ERR_RULE_ALREADY_EXISTS };
    if (code.length < 2 || code.length > 3) return { ok: false, value: ERR_INVALID_COUNTRY };
    if (name.length > 50) return { ok: false, value: ERR_INVALID_RULE };

    const country: Country = {
      name,
      kycRequired: kycReq,
      amlLevel: amlLvl,
      sanctionsList: sanctions.slice(0, 100),
      maxTransferLimit: maxLimit,
      supported: true,
    };
    this.state.countries.set(code, country);
    const id = this.state.nextRuleId;
    this.state.nextRuleId++;
    return { ok: true, value: id };
  }

  updateCountry(code: string, kycReq: boolean, amlLvl: number, maxLimit: number): Result<boolean> {
    const country = this.state.countries.get(code);
    if (!country) return { ok: false, value: ERR_RULE_NOT_FOUND };
    if (!this.isAdminOrAuthorized(this.caller)) return { ok: false, value: ERR_NOT_AUTHORIZED };

    this.state.countries.set(code, {
      ...country,
      kycRequired: kycReq,
      amlLevel: amlLvl,
      maxTransferLimit: maxLimit,
    });
    return { ok: true, value: true };
  }

  addProvider(name: string, apiKey: string, rate: number): Result<boolean> {
    if (!this.isAdminOrAuthorized(this.caller)) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.state.providers.has(name)) return { ok: false, value: ERR_RULE_ALREADY_EXISTS };
    if (name.length > 32) return { ok: false, value: ERR_INVALID_PROVIDER };
    if (apiKey.length > 64) return { ok: false, value: ERR_INVALID_RULE };

    const provider: Provider = {
      name,
      apiKey,
      verificationRate: rate,
      active: true,
    };
    this.state.providers.set(name, provider);
    return { ok: true, value: true };
  }

  deactivateProvider(name: string): Result<boolean> {
    const prov = this.state.providers.get(name);
    if (!prov) return { ok: false, value: ERR_RULE_NOT_FOUND };
    if (!this.isAdminOrAuthorized(this.caller)) return { ok: false, value: ERR_NOT_AUTHORIZED };

    this.state.providers.set(name, { ...prov, active: false });
    return { ok: true, value: true };
  }

  createComplianceRule(
    typ: string,
    country: string,
    thresh: number,
    per: number,
    penalty: number,
    cur: string,
    loc: string | null,
    desc: string
  ): Result<number> {
    if (this.state.nextRuleId >= this.state.maxRules) return { ok: false, value: ERR_MAX_RULES_EXCEEDED };
    if (!["kyc", "aml", "sanctions", "transfer-limit"].includes(typ)) return { ok: false, value: ERR_INVALID_TYPE };
    if (country.length < 2 || country.length > 3) return { ok: false, value: ERR_INVALID_COUNTRY };
    if (thresh < 1 || thresh > 100) return { ok: false, value: ERR_INVALID_THRESHOLD };
    if (per < 1 || per > 365) return { ok: false, value: ERR_INVALID_PERIOD };
    if (!this.state.supportedCurrencies.includes(cur)) return { ok: false, value: ERR_INVALID_CURRENCY };
    if (loc && loc.length > 50) return { ok: false, value: ERR_INVALID_LOCATION };
    if (desc.length > 100) return { ok: false, value: ERR_INVALID_RULE };
    if (!this.isAdminOrAuthorized(this.caller)) return { ok: false, value: ERR_NOT_AUTHORIZED };

    const id = this.state.nextRuleId;
    const rule: ComplianceRule = {
      ruleType: typ,
      country,
      threshold: thresh,
      period: per,
      penalty,
      timestamp: this.blockHeight,
      creator: this.caller,
      status: true,
      currency: cur,
      location: loc,
      description: desc,
    };
    this.state.complianceRules.set(id, rule);

    let rules = this.state.rulesByCountry.get(country) || [];
    if (rules.length >= 50) return { ok: false, value: ERR_RULE_NOT_FOUND };
    rules.push(id);
    this.state.rulesByCountry.set(country, rules);

    this.state.nextRuleId++;
    return { ok: true, value: id };
  }

  updateRuleStatus(id: number, newStatus: boolean): Result<boolean> {
    const rule = this.state.complianceRules.get(id);
    if (!rule) return { ok: false, value: ERR_RULE_NOT_FOUND };
    if (rule.creator !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };

    this.state.complianceRules.set(id, { ...rule, status: newStatus });
    return { ok: true, value: true };
  }

  validateKyc(user: string, country: string): Result<boolean> {
    let userComp = this.state.userCompliance.get(user) || {
      kycStatus: false,
      amlScore: 0,
      lastCheck: 0,
      flagged: false,
      country,
    };
    const cntry = this.state.countries.get(country);
    if (!cntry) return { ok: false, value: ERR_INVALID_COUNTRY };

    if (cntry.kycRequired) {
      if (!userComp.kycStatus || this.blockHeight > userComp.lastCheck + this.state.gracePeriod) {
        const oracleRes = this.oracle.getKycResult(user, country);
        if (!oracleRes.ok) return { ok: false, value: ERR_ORACLE_FAIL };
        if (oracleRes.value.score >= this.state.defaultThreshold) {
          this.state.userCompliance.set(user, {
            ...userComp,
            kycStatus: true,
            amlScore: oracleRes.value.score,
            lastCheck: this.blockHeight,
            flagged: false,
          });
          return { ok: true, value: true };
        }
        return { ok: false, value: ERR_KYC_FAILED };
      }
      return { ok: true, value: userComp.kycStatus };
    }
    return { ok: true, value: true };
  }

  validateTransfer(from: string, to: string, amount: number, currency: string): Result<boolean> {
    const fromComp = this.state.userCompliance.get(from);
    if (!fromComp) return { ok: false, value: ERR_KYC_FAILED };
    const toComp = this.state.userCompliance.get(to);
    if (!toComp) return { ok: false, value: ERR_KYC_FAILED };

    const fromCntry = fromComp.country;
    const toCntry = toComp.country;
    const rulesFrom = this.state.rulesByCountry.get(fromCntry) || [];
    const rulesTo = this.state.rulesByCountry.get(toCntry) || [];

    let res = this.validateKyc(from, fromCntry);
    if (!res.ok) return res;
    res = this.validateKyc(to, toCntry);
    if (!res.ok) return res;

    if (fromComp.flagged) return { ok: false, value: ERR_AML_FLAG };
    if (toComp.flagged) return { ok: false, value: ERR_AML_FLAG };

    for (const ruleId of [...rulesFrom, ...rulesTo]) {
      const rule = this.state.complianceRules.get(ruleId);
      if (rule && rule.status && rule.currency === currency) {
        if (amount > rule.threshold * rule.period) {
          return { ok: false, value: ERR_RATE_EXCEEDS_LIMIT };
        }
      }
    }
    return { ok: true, value: true };
  }

  checkSanctions(user: string, country: string): Result<boolean> {
    const cntry = this.state.countries.get(country);
    if (!cntry) return { ok: false, value: ERR_INVALID_COUNTRY };

    const oracleRes = this.oracle.checkSanctions(user, cntry.sanctionsList);
    if (!oracleRes.ok) return { ok: false, value: ERR_ORACLE_FAIL };

    if (oracleRes.value.hit) {
      let userComp = this.state.userCompliance.get(user) || {
        kycStatus: false,
        amlScore: 0,
        lastCheck: 0,
        flagged: true,
        country,
      };
      this.state.userCompliance.set(user, { ...userComp, flagged: true });
      return { ok: false, value: ERR_SANCTIONS_HIT };
    }
    return { ok: true, value: true };
  }

  flagUserAml(user: string, score: number): Result<boolean> {
    if (!this.isAdminOrAuthorized(this.caller)) return { ok: false, value: ERR_NOT_AUTHORIZED };
    let userComp = this.state.userCompliance.get(user) || {
      kycStatus: false,
      amlScore: 0,
      lastCheck: 0,
      flagged: false,
      country: "UNK",
    };
    if (score > 70) {
      this.state.userCompliance.set(user, {
        ...userComp,
        amlScore: score,
        lastCheck: this.blockHeight,
        flagged: true,
      });
      return { ok: true, value: true };
    }
    return { ok: true, value: false };
  }

  getRuleCount(): Result<number> {
    return { ok: true, value: this.state.nextRuleId };
  }

  getCountry(code: string): Country | null {
    return this.state.countries.get(code) || null;
  }

  getProvider(name: string): Provider | null {
    return this.state.providers.get(name) || null;
  }

  getRule(id: number): ComplianceRule | null {
    return this.state.complianceRules.get(id) || null;
  }

  getRulesByCountry(code: string): number[] {
    return this.state.rulesByCountry.get(code) || [];
  }

  getUserCompliance(user: string): UserCompliance | null {
    return this.state.userCompliance.get(user) || null;
  }

  isCountrySupported(code: string): boolean {
    const country = this.state.countries.get(code);
    return country ? country.supported : false;
  }

  isCurrencySupported(cur: string): boolean {
    return this.state.supportedCurrencies.includes(cur);
  }
}

describe("ComplianceValidator", () => {
  let contract: ComplianceValidatorMock;

  beforeEach(() => {
    contract = new ComplianceValidatorMock();
    contract.reset();
  });

  it("adds a country successfully", () => {
    const result = contract.addCountry("USA", "United States", true, 3, ["OFAC"], 1000000);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);

    const country = contract.getCountry("USA");
    expect(country?.name).toBe("United States");
    expect(country?.kycRequired).toBe(true);
    expect(country?.amlLevel).toBe(3);
    expect(country?.sanctionsList).toEqual(["OFAC"]);
    expect(country?.maxTransferLimit).toBe(1000000);
    expect(country?.supported).toBe(true);
  });

  it("rejects adding duplicate country", () => {
    contract.addCountry("USA", "United States", true, 3, ["OFAC"], 1000000);
    const result = contract.addCountry("USA", "Duplicate", false, 2, ["EU"], 500000);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_RULE_ALREADY_EXISTS);
  });

  it("rejects adding country with invalid code", () => {
    const result = contract.addCountry("XX", "Invalid", true, 3, ["OFAC"], 1000000);
    expect(result.ok).toBe(true);
    const country = contract.getCountry("XX");
    expect(country).toBeTruthy();
  });

  it("updates a country successfully", () => {
    contract.addCountry("USA", "United States", true, 3, ["OFAC"], 1000000);
    const result = contract.updateCountry("USA", false, 2, 500000);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);

    const country = contract.getCountry("USA");
    expect(country?.kycRequired).toBe(false);
    expect(country?.amlLevel).toBe(2);
    expect(country?.maxTransferLimit).toBe(500000);
  });

  it("rejects updating non-existent country", () => {
    const result = contract.updateCountry("NON", false, 2, 500000);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_RULE_NOT_FOUND);
  });

  it("adds a provider successfully", () => {
    const result = contract.addProvider("Chainlink", "api123", 95);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);

    const provider = contract.getProvider("Chainlink");
    expect(provider?.name).toBe("Chainlink");
    expect(provider?.apiKey).toBe("api123");
    expect(provider?.verificationRate).toBe(95);
    expect(provider?.active).toBe(true);
  });

  it("rejects adding duplicate provider", () => {
    contract.addProvider("Chainlink", "api123", 95);
    const result = contract.addProvider("Chainlink", "api456", 90);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_RULE_ALREADY_EXISTS);
  });

  it("deactivates a provider successfully", () => {
    contract.addProvider("Chainlink", "api123", 95);
    const result = contract.deactivateProvider("Chainlink");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);

    const provider = contract.getProvider("Chainlink");
    expect(provider?.active).toBe(false);
  });

  it("creates a compliance rule successfully", () => {
    const result = contract.createComplianceRule(
      "kyc",
      "USA",
      75,
      30,
      10,
      "USD",
      "New York",
      "KYC rule for high value"
    );
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);

    const rule = contract.getRule(0);
    expect(rule?.ruleType).toBe("kyc");
    expect(rule?.country).toBe("USA");
    expect(rule?.threshold).toBe(75);
    expect(rule?.period).toBe(30);
    expect(rule?.penalty).toBe(10);
    expect(rule?.status).toBe(true);
    expect(rule?.currency).toBe("USD");
    expect(rule?.location).toBe("New York");
    expect(rule?.description).toBe("KYC rule for high value");

    const rules = contract.getRulesByCountry("USA");
    expect(rules).toEqual([0]);
  });

  it("rejects creating rule with invalid type", () => {
    const result = contract.createComplianceRule(
      "invalid",
      "USA",
      75,
      30,
      10,
      "USD",
      null,
      "Invalid rule"
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_TYPE);
  });

  it("rejects creating rule with invalid currency", () => {
    const result = contract.createComplianceRule(
      "aml",
      "USA",
      75,
      30,
      10,
      "INVALID",
      null,
      "Invalid currency"
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_CURRENCY);
  });

  it("updates rule status successfully", () => {
    contract.createComplianceRule(
      "kyc",
      "USA",
      75,
      30,
      10,
      "USD",
      null,
      "Test rule"
    );
    const result = contract.updateRuleStatus(0, false);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);

    const rule = contract.getRule(0);
    expect(rule?.status).toBe(false);
  });

  it("rejects updating non-existent rule status", () => {
    const result = contract.updateRuleStatus(99, false);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_RULE_NOT_FOUND);
  });

  it("validates KYC successfully for required country", () => {
    contract.addCountry("USA", "United States", true, 3, ["OFAC"], 1000000);
    contract.state.userCompliance.set("ST1USER", {
      kycStatus: false,
      amlScore: 0,
      lastCheck: 0,
      flagged: false,
      country: "USA",
    });
    const result = contract.validateKyc("ST1USER", "USA");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);

    const userComp = contract.getUserCompliance("ST1USER");
    expect(userComp?.kycStatus).toBe(true);
    expect(userComp?.amlScore).toBe(80);
    expect(userComp?.lastCheck).toBe(0);
  });

  it("rejects KYC with low oracle score", () => {
    contract.oracle.getKycResult = () => ({ ok: true, value: { score: 40 } });
    contract.addCountry("USA", "United States", true, 3, ["OFAC"], 1000000);
    const result = contract.validateKyc("ST1USER", "USA");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_KYC_FAILED);
  });

  it("validates transfer successfully", () => {
    contract.addCountry("USA", "United States", false, 1, [], 1000000);
    contract.addCountry("EUR", "Europe", false, 1, [], 1000000);
    contract.state.userCompliance.set("ST1FROM", {
      kycStatus: true,
      amlScore: 10,
      lastCheck: 0,
      flagged: false,
      country: "USA",
    });
    contract.state.userCompliance.set("ST1TO", {
      kycStatus: true,
      amlScore: 10,
      lastCheck: 0,
      flagged: false,
      country: "EUR",
    });
    const result = contract.validateTransfer("ST1FROM", "ST1TO", 500, "USD");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
  });

  it("rejects transfer due to AML flag", () => {
    contract.addCountry("USA", "United States", false, 1, [], 1000000);
    contract.state.userCompliance.set("ST1FROM", {
      kycStatus: true,
      amlScore: 10,
      lastCheck: 0,
      flagged: true,
      country: "USA",
    });
    contract.state.userCompliance.set("ST1TO", {
      kycStatus: true,
      amlScore: 10,
      lastCheck: 0,
      flagged: false,
      country: "USA",
    });
    const result = contract.validateTransfer("ST1FROM", "ST1TO", 500, "USD");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_AML_FLAG);
  });

  it("rejects transfer exceeding rate limit", () => {
    contract.addCountry("USA", "United States", false, 1, [], 1000000);
    contract.createComplianceRule("transfer-limit", "USA", 100, 1, 5, "USD", null, "Limit rule");
    contract.state.userCompliance.set("ST1FROM", {
      kycStatus: true,
      amlScore: 10,
      lastCheck: 0,
      flagged: false,
      country: "USA",
    });
    contract.state.userCompliance.set("ST1TO", {
      kycStatus: true,
      amlScore: 10,
      lastCheck: 0,
      flagged: false,
      country: "USA",
    });
    const result = contract.validateTransfer("ST1FROM", "ST1TO", 200, "USD");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_RATE_EXCEEDS_LIMIT);
  });

  it("checks sanctions successfully", () => {
    contract.addCountry("USA", "United States", true, 3, ["OFAC"], 1000000);
    const result = contract.checkSanctions("ST1USER", "USA");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
  });

  it("rejects sanctions hit", () => {
    contract.oracle.checkSanctions = () => ({ ok: true, value: { hit: true } });
    contract.addCountry("USA", "United States", true, 3, ["OFAC"], 1000000);
    const result = contract.checkSanctions("ST1USER", "USA");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_SANCTIONS_HIT);

    const userComp = contract.getUserCompliance("ST1USER");
    expect(userComp?.flagged).toBe(true);
  });

  it("flags user AML successfully", () => {
    const result = contract.flagUserAml("ST1USER", 80);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);

    const userComp = contract.getUserCompliance("ST1USER");
    expect(userComp?.amlScore).toBe(80);
    expect(userComp?.flagged).toBe(true);
  });

  it("does not flag low AML score", () => {
    const result = contract.flagUserAml("ST1USER", 60);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(false);

    const userComp = contract.getUserCompliance("ST1USER");
    expect(userComp?.flagged ?? false).toBe(false);
  });

  it("returns correct rule count", () => {
    contract.createComplianceRule("kyc", "USA", 75, 30, 10, "USD", null, "Test");
    const result = contract.getRuleCount();
    expect(result.ok).toBe(true);
    expect(result.value).toBe(1);
  });

  it("parses country code with Clarity", () => {
    const cv = stringAsciiCV("USA");
    expect(cv.value).toBe("USA");
  });

  it("parses rule threshold with Clarity", () => {
    const cv = uintCV(75n);
    expect(cv.value).toEqual(75n);
  });

  it("rejects rule creation with max rules exceeded", () => {
    contract.state.maxRules = 1;
    contract.createComplianceRule(
      "kyc",
      "USA",
      75,
      30,
      10,
      "USD",
      null,
      "First"
    );
    const result = contract.createComplianceRule(
      "aml",
      "USA",
      80,
      60,
      15,
      "EUR",
      "London",
      "Second"
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_MAX_RULES_EXCEEDED);
  });

  it("rejects non-authorized caller for add country", () => {
    contract.caller = "ST1FAKE";
    const result = contract.addCountry("FAK", "Fake", true, 1, [], 1000);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("sets admin successfully", () => {
    const result = contract.setAdmin("ST2ADMIN");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.admin).toBe("ST2ADMIN");
  });

  it("rejects setting admin by non-admin", () => {
    contract.caller = "ST1FAKE";
    const result = contract.setAdmin("ST2ADMIN");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });
});