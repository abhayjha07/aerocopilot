import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(10000);
  await p.goto(process.env.APP_URL || "http://localhost:3000");
  await p.getByRole("link", { name: "Flight Lab" }).click();
  const f = p.frameLocator('iframe[title="Flight Lab"]');
  await f.locator("#stats b").first().waitFor();
  assert.match(await f.locator("#verdict").innerText(), /29.7%/);
  await f.locator("#mode").selectOption({ index: 1 });
  assert.match(await f.locator("#stats b").first().innerText(), /105.7/);
  await f.locator("#ask").click();
  await p.waitForFunction(() =>
    document.querySelector("textarea").value.includes("105.7"),
  );
  assert.match(await p.locator("textarea").first().inputValue(), /105.7/);
  await p.getByRole("link", { name: "Flight Lab" }).click();
  assert.match(await f.locator("#stats b").first().innerText(), /105.7/);
  await f.locator("#back").click();
  await p.locator(".lab-window").waitFor({ state: "hidden" });
  assert.equal(await p.locator(".lab-window").isVisible(), false);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
