import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const html = await readFile(new URL("./new theme rafiq.html", import.meta.url), "utf8");
const appScript = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1])
  .find(script => script.includes("function stats(k)"));
const statsStart = appScript.indexOf("        function stats(k) {");
const statsEnd = appScript.indexOf("\n        function showShuttleAudit", statsStart);
assert.ok(statsStart >= 0 && statsEnd > statsStart, "Could not locate app stats function");
const statsSource = appScript.slice(statsStart, statsEnd);
const guestDaysStart = appScript.indexOf("        function guestPlayDays(p) {");
const guestDaysEnd = appScript.indexOf("\n        function guestDailyCharge", guestDaysStart);
assert.ok(guestDaysStart >= 0 && guestDaysEnd > guestDaysStart, "Could not locate guest day counter");
const guestDaysSource = appScript.slice(guestDaysStart, guestDaysEnd);
const dailyChargeStart = appScript.indexOf("        function guestDailyCharge(p, r) {");
const statusStart = appScript.indexOf("        function status(p, r) {");
const statusEnd = appScript.indexOf("\n        function stats", statusStart);
assert.ok(dailyChargeStart >= 0 && statusStart > dailyChargeStart && statusEnd > statusStart, "Could not locate guest fee calculation");
const feeAndStatusSource = appScript.slice(dailyChargeStart, statusEnd);
const exportFeeStart = appScript.indexOf("        function exportPlayerFeeText(p, r, shuttleRate) {");
const exportFeeEnd = appScript.indexOf("\n        function stats", exportFeeStart);
assert.ok(exportFeeStart >= 0 && exportFeeEnd > exportFeeStart, "Could not locate export fee formatter");
const exportFeeSource = appScript.slice(exportFeeStart, exportFeeEnd);
const DEF = { present: true, asGuest: false, court: 0, shuttle: 0, guest: 0 };

function runStats(members, month) {
  const db = { members, months: { "2026-12": month } };
  const factory = new Function(
    "db", "DEF", "M", "openingAuto", "shutOpenAuto", "isPlayer",
    `let cur = "2026-12"; ${guestDaysSource}; ${statsSource}; return stats;`
  );
  return factory(db, DEF, () => month, () => 0, () => 0, player => player.present && !player.asGuest)("2026-12");
}

function monthData(pay, guests = []) {
  return {
    rate: { court: 1000, shuttle: 350, guest: 200 },
    pay,
    guests,
    expenses: [],
    boxes: [],
    opening: 0,
    shutOpening: 0
  };
}

test("guest member court fee is included with court, and shuttle sum remains exact", () => {
  const members = Array.from({ length: 8 }, (_, index) => ({ id: `player-${index}` }))
    .concat({ id: "guest-member" });
  const pay = Object.fromEntries(members.map(member => [member.id,
    member.id === "guest-member"
      ? { present: true, asGuest: true, guest: 1000, shuttle: 0 }
      : { present: true, asGuest: false, court: 1000, shuttle: 350 }
  ]));
  const result = runStats(members, monthData(pay));

  assert.equal(result.courtPaid, 9000);
  assert.equal(result.courtPayers, 8);
  assert.equal(result.guestCourtPayers, 1);
  assert.equal(result.guestMembers, 1);
  assert.equal(result.guestPaid, 0);
  assert.equal(result.shutPaid, 2800);
  assert.equal(result.closing, 11800);
});

test("standalone Guests-page payments remain guest revenue", () => {
  const result = runStats([], monthData({}, [{ id: "guest", name: "Guest", amount: 600, paid: true }]));

  assert.equal(result.courtPaid, 0);
  assert.equal(result.guestPaid, 600);
  assert.equal(result.guestTotal, 600);
  assert.equal(result.guestCount, 1);
  assert.equal(result.closing, 600);
});

test("guest shuttle tile total excludes regular-player shuttle payments", () => {
  const members = [{ id: "player" }, { id: "guest-member" }];
  const pay = {
    player: { present: true, asGuest: false, court: 1000, shuttle: 350 },
    "guest-member": { present: true, asGuest: true, guest: 1000, shuttle: 120 }
  };
  const result = runStats(members, monthData(pay));

  assert.equal(result.guestShuttlePaid, 120);
  assert.equal(result.guestShuttlePayers, 1);
  assert.equal(result.shutPaid, 470);
});

test("guest monthly court fee is present days times the daily rate", () => {
  const feeStatus = new Function(`${guestDaysSource}; ${feeAndStatusSource}; return { guestPlayDays, guestDailyCharge, status };`)();
  const payment = {
    present: true,
    asGuest: true,
    guest: 300,
    shuttle: 0,
    guestAttendance: [
      { date: "2026-12-01", present: true },
      { date: "2026-12-02", present: false },
      { date: "2026-12-03", present: true }
    ]
  };
  const rate = { court: 1000, shuttle: 350, guest: 200 };

  assert.equal(feeStatus.guestPlayDays(payment), 2);
  assert.equal(feeStatus.guestDailyCharge(payment, rate), 400);
  assert.deepEqual(feeStatus.status(payment, rate), { s: "partial", paid: 300, due: 100 });
});

test("export displays a player's saved court and shuttle amounts", () => {
  const guestCharge = (payment, rate) => payment.guestAttendance.filter(day => day.present).length * rate.guest;
  const money = amount => `₹${Math.round(amount)}`;
  const formatFees = new Function("guestDailyCharge", "money", `${exportFeeSource}; return exportPlayerFeeText;`)(guestCharge, money);

  assert.equal(formatFees({ present: true, asGuest: false, court: 500, shuttle: 250 }, { court: 1000, guest: 200 }, 350), "Court ₹500 · Shuttle ₹250");
});
