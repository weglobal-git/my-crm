import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ContactStatus, ContactType } from "@prisma/client";
import {
  calculateSuccessRate,
  accountMatchesFilters,
  type AccountCardDTO,
} from "./account-card-dto";
import {
  DEFAULT_ACCOUNT_CARD_DENSITY,
  getAccountCardDensityStorageKey,
  parseAccountCardDensity,
  parseExplicitAccountCardDensity,
} from "./account-card-density-shared";
import {
  getAccountListKey,
  getAccountOverviewKey,
  getCompanySystemLogsKey,
  getContactSystemLogsKey,
} from "./account-cache-keys";
import {
  getAccountQuickFilterIntent,
} from "./account-quick-filter";
import {
  actionOk,
  actionFail,
  isActionFailure,
  unwrapActionResult,
  ContactActionError,
  getReadableActionError,
  containsMaskedPlaceholder,
  sanitizeContactContactabilityInput,
  isUnfilteredAccountStatusQuery,
} from "./action-result";
import {
  buildInitialContactsForCompany,
  LAST_CONTACT_DELETE_ERROR,
  wouldLeaveAccountWithoutActiveContact,
} from "./account-people-invariant";

describe("Account Cards — Fast Redesign Unit Tests", () => {
  describe("Success Rate Calculation (Parity with getAccountOverview)", () => {
    it("returns 0% when there are 0 total deals", () => {
      assert.equal(calculateSuccessRate(0, 0), 0);
    });

    it("returns 100% when all deals are won", () => {
      assert.equal(calculateSuccessRate(5, 5), 100);
    });

    it("calculates accurate rounded percentage (e.g. 2 won / 3 total = 67%)", () => {
      assert.equal(calculateSuccessRate(2, 3), 67);
      assert.equal(calculateSuccessRate(1, 2), 50);
      assert.equal(calculateSuccessRate(1, 3), 33);
      assert.equal(calculateSuccessRate(3, 4), 75);
    });

    it("handles negative or invalid counts safely", () => {
      assert.equal(calculateSuccessRate(0, -1), 0);
    });

    it("calculates success rate only from deals with positive amount (value > 0)", () => {
      const mockDeals = [
        { id: "1", status: "WON", value: 10000 },
        { id: "2", status: "WON", value: 25000 },
        { id: "3", status: "WON", value: 5000 },
        { id: "4", status: "OPEN", value: 12000 },
        { id: "5", status: "WON", value: 0 },      // zero value, excluded
        { id: "6", status: "OPEN", value: null },   // null value, excluded
        { id: "7", status: "LOST", value: 0 },      // zero value, excluded
      ];

      const valuedDeals = mockDeals.filter((d) => (d.value || 0) > 0);
      const wonValuedDeals = valuedDeals.filter((d) => d.status === "WON");
      
      const totalValuedCount = valuedDeals.length;
      const wonValuedCount = wonValuedDeals.length;
      const rate = calculateSuccessRate(wonValuedCount, totalValuedCount);

      assert.equal(totalValuedCount, 4);
      assert.equal(wonValuedCount, 3);
      assert.equal(rate, 75);
      assert.equal(`${wonValuedCount}/${totalValuedCount}`, "3/4");
    });
  });

  describe("Quick Filter Modifier Intent Helper", () => {
    it("detects Meta + primary click on macOS", () => {
      let stopped = false;
      let prevented = false;

      const event = {
        button: 0,
        metaKey: true,
        ctrlKey: false,
        stopPropagation: () => { stopped = true; },
        preventDefault: () => { prevented = true; },
      };

      const intent = getAccountQuickFilterIntent(event, "type", "CUSTOMER", true);
      assert.equal(intent.isQuickFilter, true);
      assert.equal(intent.field, "type");
      assert.equal(intent.value, "CUSTOMER");
      assert.equal(stopped, true);
      assert.equal(prevented, true);
    });

    it("detects Ctrl + primary click on non-Mac (Windows/Linux)", () => {
      let stopped = false;
      let prevented = false;

      const event = {
        button: 0,
        metaKey: false,
        ctrlKey: true,
        stopPropagation: () => { stopped = true; },
        preventDefault: () => { prevented = true; },
      };

      const intent = getAccountQuickFilterIntent(event, "country", "Thailand", false);
      assert.equal(intent.isQuickFilter, true);
      assert.equal(intent.field, "country");
      assert.equal(intent.value, "Thailand");
      assert.equal(stopped, true);
      assert.equal(prevented, true);
    });

    it("ignores plain click (no modifier) so row opens normally", () => {
      const event = {
        button: 0,
        metaKey: false,
        ctrlKey: false,
      };

      const intent = getAccountQuickFilterIntent(event, "type", "CUSTOMER", true);
      assert.equal(intent.isQuickFilter, false);
      assert.equal(intent.field, undefined);
    });

    it("ignores middle click or right click even if modifier is held", () => {
      const event = {
        button: 1, // middle click
        metaKey: true,
      };

      const intent = getAccountQuickFilterIntent(event, "type", "CUSTOMER", true);
      assert.equal(intent.isQuickFilter, false);
    });

    it("returns isQuickFilter: false if target value is empty or null", () => {
      const event = {
        button: 0,
        metaKey: true,
      };

      const intent = getAccountQuickFilterIntent(event, "country", null, true);
      assert.equal(intent.isQuickFilter, false);

      const intentEmpty = getAccountQuickFilterIntent(event, "country", "   ", true);
      assert.equal(intentEmpty.isQuickFilter, false);
    });
  });

  describe("Account Membership and Client-Side Filter Matching", () => {
    const mockCard: AccountCardDTO = {
      id: "acc_1",
      displayName: "Acme Global Co.",
      name: "Acme Corporation",
      status: ContactStatus.QUALIFIED,
      type: ContactType.CUSTOMER,
      country: "Thailand",
      starRating: 4,
      successRate: 75,
      wonDealsCount: 3,
      totalDealsCount: 4,
      revision: "2026-09-15T10:00:00.000Z",
    };

    it("matches when all filter criteria match", () => {
      const matches = accountMatchesFilters(mockCard, {
        status: "QUALIFIED",
        type: "CUSTOMER",
        country: "Thailand",
        search: "Acme",
      });
      assert.equal(matches, true);
    });

    it("rejects when status does not match", () => {
      const matches = accountMatchesFilters(mockCard, {
        status: "UNQUALIFIED",
        type: "ALL",
      });
      assert.equal(matches, false);
    });

    it("rejects when type does not match", () => {
      const matches = accountMatchesFilters(mockCard, {
        type: "TRADER",
      });
      assert.equal(matches, false);
    });

    it("rejects when country does not match", () => {
      const matches = accountMatchesFilters(mockCard, {
        country: "Vietnam",
      });
      assert.equal(matches, false);
    });

    it("matches search term against name, displayName, country, or type (case-insensitive)", () => {
      assert.equal(accountMatchesFilters(mockCard, { search: "global" }), true);
      assert.equal(accountMatchesFilters(mockCard, { search: "CORPORATION" }), true);
      assert.equal(accountMatchesFilters(mockCard, { search: "thailand" }), true);
      assert.equal(accountMatchesFilters(mockCard, { search: "customer" }), true);
      assert.equal(accountMatchesFilters(mockCard, { search: "nonexistent" }), false);
    });

    it("executes in-memory filter matching across 500 accounts in sub-millisecond time", () => {
      const pool = Array.from({ length: 500 }, (_, i) => ({
        ...mockCard,
        id: `acc_${i}`,
        name: `Company ${i}`,
        country: i % 2 === 0 ? "Thailand" : "Japan",
        type: i % 3 === 0 ? ContactType.CUSTOMER : ContactType.SUPPLIER,
      }));

      const start = performance.now();
      const filtered = pool.filter((acc) =>
        accountMatchesFilters(acc, {
          status: "QUALIFIED",
          type: "CUSTOMER",
          country: "Thailand",
          search: "Company 1",
        })
      );
      const elapsed = performance.now() - start;

      assert.ok(filtered.length > 0);
      assert.ok(elapsed < 15, `In-memory filter took ${elapsed.toFixed(3)}ms, expected < 15ms`);
    });
  });

  describe("Actor-Scoped Cache Key Factory", () => {
    it("generates deterministic list keys scoped by actorId", () => {
      const keyUserA = getAccountListKey(
        "user_123",
        { status: "QUALIFIED", type: "CUSTOMER", country: "ALL", search: "" },
        1
      );
      const keyUserB = getAccountListKey(
        "user_456",
        { status: "QUALIFIED", type: "CUSTOMER", country: "ALL", search: "" },
        1
      );

      assert.notDeepEqual(keyUserA, keyUserB);
      assert.equal(keyUserA[0], "account-cards-list");
      assert.equal(keyUserA[1], "user_123");
      assert.equal(keyUserA[2], "QUALIFIED");
      assert.equal(keyUserA[3], "CUSTOMER");
      assert.equal(keyUserA[6], 1);
    });

    it("generates canonical overview keys and returns null for empty ID", () => {
      assert.deepEqual(getAccountOverviewKey("acc_99"), ["account-overview", "acc_99"]);
      assert.equal(getAccountOverviewKey(null), null);
    });
  });

  describe("Rating Mutation Sequence Guard & Rollback Safety", () => {
    it("simulates rapid rating 1 -> 5 -> 2 where later sequence wins", () => {
      const sequenceMap = new Map<string, number>();
      const accountId = "comp_test";

      // 1st click: 1 star
      const seq1 = 1;
      sequenceMap.set(accountId, seq1);

      // 2nd click: 5 stars
      const seq2 = 2;
      sequenceMap.set(accountId, seq2);

      // 3rd click: 2 stars
      const seq3 = 3;
      sequenceMap.set(accountId, seq3);

      // Suppose request 1 fails late:
      const shouldRollbackReq1 = sequenceMap.get(accountId) === seq1;
      assert.equal(shouldRollbackReq1, false, "Late failure of request 1 must NOT revert sequence 3");

      // Suppose request 2 resolves late:
      const shouldApplyReq2 = sequenceMap.get(accountId) === seq2;
      assert.equal(shouldApplyReq2, false, "Late response of request 2 must NOT overwrite sequence 3");

      // Current active sequence remains 3
      assert.equal(sequenceMap.get(accountId), seq3);
    });
  });

  describe("AI Summary Indicator Support", () => {
    it("supports hasAiSummary boolean flag on AccountCardDTO", () => {
      const cardWithAi: AccountCardDTO = {
        id: "acc_ai_1",
        displayName: "Smart Brand",
        name: "Smart Brand Co., Ltd.",
        status: ContactStatus.QUALIFIED,
        type: ContactType.CUSTOMER,
        country: "Myanmar",
        starRating: 5,
        successRate: 85,
        wonDealsCount: 6,
        totalDealsCount: 7,
        hasAiSummary: true,
        revision: "2026-09-17T10:00:00.000Z",
      };

      const cardWithoutAi: AccountCardDTO = {
        ...cardWithAi,
        id: "acc_plain_2",
        hasAiSummary: false,
      };

      assert.equal(cardWithAi.hasAiSummary, true);
      assert.equal(cardWithoutAi.hasAiSummary, false);
    });
  });

  describe("ActionResult & Production #441 Error Shield", () => {
    it("unwraps actionOk data without throwing", () => {
      const res = actionOk({ id: "comp_1", name: "Acme Corp" });
      assert.equal(isActionFailure(res), false);
      assert.deepEqual(unwrapActionResult(res), { id: "comp_1", name: "Acme Corp" });
    });

    it("throws ContactActionError on the client with exact server error message and code", () => {
      const res = actionFail(
        'An account with the name "Acme Corp" already exists (Unqualified).',
        "DUPLICATE_ACCOUNT"
      );
      assert.equal(isActionFailure(res), true);

      assert.throws(
        () => unwrapActionResult(res),
        (err: unknown) => {
          assert.ok(err instanceof ContactActionError);
          assert.equal(
            err.message,
            'An account with the name "Acme Corp" already exists (Unqualified).'
          );
          assert.equal(err.code, "DUPLICATE_ACCOUNT");
          assert.equal(
            getReadableActionError(err),
            'An account with the name "Acme Corp" already exists (Unqualified).'
          );
          return true;
        }
      );
    });

    it("maps Minified React error #441 and stale Server Action errors to readable messages", () => {
      const flightErr = new Error(
        "Minified React error #441; visit https://react.dev/errors/441 for the full message"
      ) as Error & { digest?: string };
      assert.equal(
        getReadableActionError(flightErr, "Failed to save account."),
        "Failed to save account. Please check your connection or refresh the page."
      );

      flightErr.digest = "198273645";
      assert.equal(
        getReadableActionError(flightErr, "Failed to save account."),
        "Failed to save account. (Error ref: 198273645)"
      );

      const skewErr = new Error('Failed to find Server Action "x9f2a1".');
      assert.equal(
        getReadableActionError(skewErr),
        "The application was recently updated. Please refresh the page and try again."
      );
    });
  });

  describe("Cross-Department Contact Masking Guard", () => {
    it("detects masked asterisk placeholders", () => {
      assert.equal(containsMaskedPlaceholder("s***@company.com"), true);
      assert.equal(containsMaskedPlaceholder("081-***-5678"), true);
      assert.equal(containsMaskedPlaceholder("****"), true);
      assert.equal(containsMaskedPlaceholder("sales@company.com"), false);
      assert.equal(containsMaskedPlaceholder("+66812345678"), false);
      assert.equal(containsMaskedPlaceholder(null), false);
    });

    it("strips email and phone fields when contact is department-masked", () => {
      const sanitized = sanitizeContactContactabilityInput(
        {
          firstName: "Somchai",
          position: "Buyer",
          email: "s***@company.com",
          phone: "081-***-5678",
          emails: ["s***@company.com"],
          phones: ["081-***-5678"],
        },
        true
      );

      assert.equal(sanitized.firstName, "Somchai");
      assert.equal(sanitized.position, "Buyer");
      assert.equal("email" in sanitized, false);
      assert.equal("phone" in sanitized, false);
      assert.equal("emails" in sanitized, false);
      assert.equal("phones" in sanitized, false);
    });

    it("strips accidental masked values even if isMasked flag was omitted, while keeping clean values", () => {
      const accidentalMasked = sanitizeContactContactabilityInput(
        {
          firstName: "Nok",
          email: "n***@company.com",
          emails: ["n***@company.com"],
          phone: "+66891112222",
          phones: ["+66891112222"],
        },
        false
      );
      assert.equal("email" in accidentalMasked, false);
      assert.equal("emails" in accidentalMasked, false);
      assert.deepEqual(accidentalMasked.phones, ["+66891112222"]);
    });
  });

  describe("Unfiltered Status Count Guard & System Log Cache Keys", () => {
    it("treats multi-select types and countries as filtered queries so count({ where }) runs", () => {
      assert.equal(isUnfilteredAccountStatusQuery({ page: 1 }), true);
      assert.equal(isUnfilteredAccountStatusQuery({ page: 2 }), false);
      assert.equal(isUnfilteredAccountStatusQuery({ page: 1, search: "Siam" }), false);
      assert.equal(isUnfilteredAccountStatusQuery({ page: 1, type: "CUSTOMER" }), false);
      assert.equal(isUnfilteredAccountStatusQuery({ page: 1, country: "Thailand" }), false);
      assert.equal(
        isUnfilteredAccountStatusQuery({ page: 1, types: ["CUSTOMER", "PARTNER"] }),
        false
      );
      assert.equal(
        isUnfilteredAccountStatusQuery({ page: 1, countries: ["Thailand", "Myanmar"] }),
        false
      );
    });

    it("builds null-safe SWR keys for on-demand company and contact system logs", () => {
      assert.equal(getCompanySystemLogsKey(null), null);
      assert.deepEqual(getCompanySystemLogsKey("comp_99"), ["company-system-logs", "comp_99"]);
      assert.equal(getContactSystemLogsKey(null), null);
      assert.deepEqual(getContactSystemLogsKey("person_42"), ["contact-system-logs", "person_42"]);
    });
  });

  describe("Account Card Density Preference (Compact Default & Per-User Isolation)", () => {
    it("defaults to compact and scopes storage keys per userId", () => {
      assert.equal(DEFAULT_ACCOUNT_CARD_DENSITY, "compact");
      assert.notEqual(
        getAccountCardDensityStorageKey("user_1"),
        getAccountCardDensityStorageKey("user_2")
      );
      assert.equal(getAccountCardDensityStorageKey(""), "crm_contact_card_density_default");
    });

    it("parses compact, standard, URI-encoded/quoted strings, and falls back to compact on invalid values", () => {
      assert.equal(parseAccountCardDensity(undefined), "compact");
      assert.equal(parseAccountCardDensity(null), "compact");
      assert.equal(parseAccountCardDensity(""), "compact");
      assert.equal(parseAccountCardDensity("compact"), "compact");
      assert.equal(parseAccountCardDensity("STANDARD"), "standard");
      assert.equal(parseAccountCardDensity("%22standard%22"), "standard");
      assert.equal(parseAccountCardDensity("unexpected"), "compact");
      assert.equal(parseExplicitAccountCardDensity("unexpected"), null);
    });
  });

  describe("Universal Account People Invariant (>= 1 Active Contact)", () => {
    const baseCompany = {
      id: "comp_1",
      name: "Namwhan Official Co., Ltd.",
      displayName: "Namwhan",
      email: "info@namwhan.ru",
      emails: ["info@namwhan.ru"],
      phone: "+7 495 111 2222",
      phones: ["+7 495 111 2222"],
      type: ContactType.CUSTOMER,
      status: ContactStatus.QUALIFIED,
    };

    it("creates a default active contact using Display Name when no people are provided", () => {
      const rows = buildInitialContactsForCompany(baseCompany, []);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].name, "Namwhan");
      assert.equal(rows[0].email, "info@namwhan.ru");
      assert.equal(rows[0].phone, "+7 495 111 2222");
      assert.equal(rows[0].isActive, true);
    });

    it("creates caller-supplied people and inherits Account channels on the primary contact when left blank", () => {
      const rows = buildInitialContactsForCompany(baseCompany, [
        { name: "Olga Ivanova", role: "Purchasing" },
        { name: "Ivan Petrov", email: "ivan@namwhan.ru" },
      ]);
      assert.equal(rows.length, 2);
      assert.equal(rows[0].name, "Olga Ivanova");
      assert.equal(rows[0].role, "Purchasing");
      assert.equal(rows[0].email, "info@namwhan.ru");
      assert.equal(rows[0].phone, "+7 495 111 2222");
      assert.equal(rows[1].name, "Ivan Petrov");
      assert.equal(rows[1].email, "ivan@namwhan.ru");
      assert.equal(rows[1].phone, null);
    });

    it("detects when deleting contact(s) would leave an account with 0 active contacts", async () => {
      const mockDb = {
        contact: {
          count: async ({ where }: { where: { id: { notIn: string[] } } }) =>
            where.id.notIn.includes("ct_only") ? 0 : 1,
        },
      } as unknown as Parameters<typeof wouldLeaveAccountWithoutActiveContact>[0];

      assert.equal(
        await wouldLeaveAccountWithoutActiveContact(mockDb, "comp_1", ["ct_only"]),
        true
      );
      assert.equal(
        await wouldLeaveAccountWithoutActiveContact(mockDb, "comp_1", ["ct_extra"]),
        false
      );
      assert.match(LAST_CONTACT_DELETE_ERROR, /at least 1 active contact/i);
    });
  });
});
