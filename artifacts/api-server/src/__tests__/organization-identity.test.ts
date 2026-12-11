import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractEmailDomain,
  normalizeOrganizationName,
  normalizeWebsiteDomain,
  sharesCompanyIdentity,
} from "../lib/organization-identity.js";

describe("organization identity rules", () => {
  it("normalizes company names, website hosts, and email domains", () => {
    assert.equal(normalizeOrganizationName("  Acme   Stone "), "acme stone");
    assert.equal(normalizeWebsiteDomain("https://www.AcmeStone.com/catalog"), "acmestone.com");
    assert.equal(extractEmailDomain(" Owner@AcmeStone.com "), "acmestone.com");
  });

  it("blocks a same-name company that shares either identity domain", () => {
    assert.equal(
      sharesCompanyIdentity(
        { name: "Acme Stone", websiteUrl: "https://new.example", emailDomain: "acme.com" },
        { name: "ACME  Stone", websiteUrl: "https://old.example", emailDomain: "acme.com" },
      ),
      true,
    );
    assert.equal(
      sharesCompanyIdentity(
        { name: "Acme Stone", websiteUrl: "https://www.acme.com", emailDomain: "new.example" },
        { name: "Acme Stone", websiteUrl: "https://acme.com", emailDomain: "old.example" },
      ),
      true,
    );
  });

  it("allows a same-name company when both identity domains differ", () => {
    assert.equal(
      sharesCompanyIdentity(
        { name: "Acme Stone", websiteUrl: "https://acme-west.example", emailDomain: "acme-west.example" },
        { name: "Acme Stone", websiteUrl: "https://acme-east.example", emailDomain: "acme-east.example" },
      ),
      false,
    );
    assert.equal(
      sharesCompanyIdentity(
        { name: "Different Name", websiteUrl: "https://acme.com", emailDomain: "acme.com" },
        { name: "Acme Stone", websiteUrl: "https://acme.com", emailDomain: "acme.com" },
      ),
      false,
    );
  });
});
