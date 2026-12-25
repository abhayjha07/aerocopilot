import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const started = Date.now();
  await page.goto(process.env.LAB_URL || "http://localhost:8150/lab/");
  await page.locator("#stats b").first().waitFor();
  console.log("First solve ms", Date.now() - started);
  for (const width of [360, 768, 1440]) {
    await page.setViewportSize({ width, height: 930 });
    await page.screenshot({ path: "/tmp/flight" + width + ".png" });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await page.click("#pin");
  await page.click("#compact");
  await page.locator("#compare svg").waitFor();
  page.once("dialog", (d) => d.accept("Test"));
  await page.click("#save");
  await page.reload();
  await page.selectOption("#history", { index: 1 });
  await page.locator("#stats b").first().waitFor();
  for (const id of ["export", "csv", "json"]) {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#" + id),
    ]);
    assert.equal(await download.failure(), null);
  }
  await page.selectOption("#mode", { index: 1 });
  await page.locator("#pick").press("Home");
  await page.click("#view");
  await page.fill("[name=mass]", "20");
  await page.click("form button");
  await page.waitForFunction(() =>
    document.querySelector("#status").textContent.includes("Increase span"),
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
