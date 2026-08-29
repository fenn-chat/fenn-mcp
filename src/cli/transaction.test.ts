import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Transaction } from "./transaction.js";

test("rollback runs in reverse order and continues past failures", async () => {
  const order: string[] = [];
  const tx = new Transaction();
  tx.record("first", async () => {
    order.push("first");
  });
  tx.record("second", async () => {
    throw new Error("nope");
  });
  tx.record("third", async () => {
    order.push("third");
  });
  const report = await tx.rollback();
  assert.deepEqual(order, ["third", "first"]);
  assert.deepEqual(report.restored, ["third", "first"]);
  assert.deepEqual(report.failed, [{ label: "second", error: "nope" }]);
  assert.deepEqual(tx.labels, []);
});
