import assert from "node:assert/strict";
import test from "node:test";
import { buildTemplatePayload, getZonedParts, isReminderWindow, normalizeRecipients } from "./server.mjs";

test("reminder window opens at 9am on or after the 8th in configured timezone", () => {
  const dueAt = getZonedParts(new Date("2026-12-08T03:30:00.000Z"), "Asia/Kolkata");
  const beforeDate = getZonedParts(new Date("2026-12-07T03:30:00.000Z"), "Asia/Kolkata");
  const beforeHour = getZonedParts(new Date("2026-12-08T03:29:00.000Z"), "Asia/Kolkata");
  assert.equal(dueAt.month, "2026-12");
  assert.equal(isReminderWindow(dueAt, 9), true);
  assert.equal(isReminderWindow(beforeDate, 9), false);
  assert.equal(isReminderWindow(beforeHour, 9), false);
});

test("sync recipient normalization requires consent, a valid phone, and a positive due", () => {
  const recipients = normalizeRecipients([
    { id: "a", name: "Asha", phone: "+91 98765 43210", due: 350, optedIn: true },
    { id: "b", name: "Bala", phone: "9876543210", due: 200, optedIn: false },
    { id: "c", name: "Chitra", phone: "", due: 100, optedIn: true },
    { id: "d", name: "Devi", phone: "919876543211", due: 0, optedIn: true }
  ]);
  assert.deepEqual(recipients, [{ id: "a", name: "Asha", phone: "919876543210", due: 350, optedIn: true }]);
});

test("template contains direct recipient and month-specific amount parameters", () => {
  const payload = buildTemplatePayload({ id: "a", name: "Asha", phone: "919876543210", due: 350 }, "2026-12", "monthly_payment_reminder", "en_US");
  assert.equal(payload.to, "919876543210");
  assert.equal(payload.type, "template");
  assert.deepEqual(payload.template.components[0].parameters.map(parameter => parameter.text), ["Asha", "₹350", "December 2026"]);
});
