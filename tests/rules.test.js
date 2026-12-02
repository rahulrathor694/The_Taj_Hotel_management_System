const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const rules = require("../src/services/rulesService");
const pdf = require("../src/services/pdfService");

const MON = "2027-03-01";
const TUE = "2027-03-02";
const WED = "2027-03-03";
const THU = "2027-03-04";

describe("Overlap rules", () => {
  it("detects same and partial overlapping ranges", () => {
    assert.equal(rules.overlaps(MON, WED, MON, WED), true);
    assert.equal(rules.overlaps(MON, WED, TUE, THU), true);
    assert.equal(rules.overlaps(MON, THU, TUE, WED), true);
  });

  it("allows back-to-back check-out and check-in", () => {
    assert.equal(rules.overlaps(MON, TUE, TUE, WED), false);
    assert.equal(rules.overlaps(TUE, WED, MON, TUE), false);
  });
});

describe("Stay validation", () => {
  it("rejects past, zero-night, negative, and >30 night stays", () => {
    for (const [a, b] of [
      [MON, WED],
      [TUE, TUE],
      [WED, TUE],
      [TUE, "2027-05-01"],
    ]) {
      assert.throws(() => rules.validateStay(a, b, TUE));
    }
  });

  it("counts nights accurately", () => {
    assert.equal(rules.validateStay(MON, THU, MON), 3);
  });
});

describe("Pricing and GST slabs", () => {
  it("computes 5% low slab correctly", () => {
    const q = rules.quote(2000, MON, WED);
    assert.equal(q.room_charge, 4000);
    assert.equal(q.tax_rate, 5);
    assert.equal(q.tax, 200);
    assert.equal(q.total, 4200);
  });

  it("applies 18% high slab and boundary at 7500", () => {
    assert.equal(rules.quote(8000, MON, TUE).tax_rate, 18);
    assert.equal(rules.quote(7500, MON, TUE).tax_rate, 5);
  });

  it("discount can lower the GST slab", () => {
    const q = rules.quote(8000, MON, TUE, { discountPercent: 10 });
    assert.equal(q.discount, 800);
    assert.equal(q.tax_rate, 5);
    assert.equal(q.total, 7560);
  });

  it("applies weekend surcharge on Friday and Saturday nights", () => {
    const q = rules.quote(1000, "2027-03-04", "2027-03-07", { weekendSurcharge: 20 });
    assert.equal(q.room_charge, 3400);
  });
});

describe("Cancellation", () => {
  it("is free before the 48-hour window", () => {
    const now = new Date("2027-03-01T14:00:00+05:30");
    assert.equal(rules.cancellationFee(4200, WED, now), 0);
  });

  it("charges fee inside the 48-hour window", () => {
    const now = new Date("2027-03-01T14:01:00+05:30");
    assert.equal(rules.cancellationFee(4200, WED, now), 2100);
  });
});

describe("Booking workflow transitions", () => {
  it("enforces allowed and blocked transitions", () => {
    assert.equal(rules.canTransition("CONFIRMED", "CHECKED_IN"), true);
    assert.equal(rules.canTransition("PENDING", "CHECKED_IN"), false);
    assert.equal(rules.canTransition("CANCELLED", "CONFIRMED"), false);
    assert.equal(rules.canTransition("CHECKED_IN", "CANCELLED"), false);
  });
});

describe("Formats and sanitizers", () => {
  it("normalises Indian mobile numbers", () => {
    for (const raw of ["9876543210", "+91 98765 43210", "09876543210", "919876543210"]) {
      assert.equal(rules.normaliseMobile(raw), "9876543210");
    }
    for (const bad of ["1234567890", "98765", "", null, "98765432101"]) {
      assert.throws(() => rules.normaliseMobile(bad));
    }
  });

  it("formats INR with Indian digit grouping", () => {
    assert.equal(rules.inr(1234567.5), "₹12,34,567.50");
    assert.equal(rules.inr(100000), "₹1,00,000.00");
    assert.equal(rules.inr(999), "₹999.00");
    assert.equal(rules.inr(-2500), "-₹2,500.00");
  });

  it("neutralises spreadsheet formula injection", () => {
    assert.equal(rules.safeCell("=1+1"), "'=1+1");
    assert.equal(rules.safeCell("Priya"), "Priya");
  });
});

describe("PDF generation", () => {
  it("renders invoice and report PDFs safely", async () => {
    const data = {
      subtotal: "0.00",
      discount: "0.00",
      cgst: "0.00",
      sgst: "0.00",
      payable: "0.00",
      paid: "0.00",
      refunded: "0.00",
      balance: "0.00",
      hotel: "THE TAJ",
      address: "Udaipur",
      gstin: "",
      customer: "<b>A & B",
      email: "a@x.in",
      reference: "TAJ-1",
      check_in: "01/03/2027",
      check_out: "02/03/2027",
      date: "01/03/2027",
      lines: [{ label: "Room <101>", amount: "2000.00" }],
    };
    const invBuf = await pdf.invoicePdf(data, "INV-1");
    const repBuf = await pdf.reportPdf("Test", ["A"], [["<x>"]]);
    const emptyBuf = await pdf.reportPdf("Empty", ["A"], []);

    assert.equal(invBuf.subarray(0, 4).toString(), "%PDF");
    assert.equal(repBuf.subarray(0, 4).toString(), "%PDF");
    assert.equal(emptyBuf.subarray(0, 4).toString(), "%PDF");
  });
});
