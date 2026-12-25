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
  await page.click("#wire");
  assert.equal(await page.getAttribute("#wire", "aria-pressed"), "true");
  await page.click("#side");
  await page.click("#home");
  await page.locator("#plot svg").press("ArrowRight");
  assert.match(await page.innerText("#plot output"), /Span/);
  await page.click("#plot .enlarge");
  await page.locator("dialog.expanded").waitFor();
  await page.getByText("Zoom 2×",{exact:true}).click()
  await page.locator(".magnified").waitFor()
  await page.getByText("Fit chart",{exact:true}).click()
  await page.keyboard.press("Escape");
  await page.click("#pin");
  await page.click("#compact");
  await page.locator("#compare svg").waitFor();
  await page.click("#save");
  await page.fill("#revisionName", "Test");
  await page.click("#store");
  await page.click("#manage");
  await page.getByText("Duplicate", { exact: true }).click();
  assert.equal(await page.locator("#saved section").count(), 2);
  await page.locator("#saved input").first().fill("Second");
  await page.getByText("Rename", { exact: true }).first().click();
  assert.equal(
    await page.locator("#saved input").first().inputValue(),
    "Second",
  );
  await page.getByText("Delete", { exact: true }).first().click();
  await page.getByText("Confirm delete", { exact: true }).click();
  await page.click("#closeLibrary");
  await page.reload();
  await page.selectOption("#history", { index: 1 });
  await page.locator("#stats b").first().waitFor();
  for (const id of ["export", "csv", "json"]) {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#" + id),
    ]);
    assert.equal(await download.failure(), null);
    if (id === "json") {
      await page.click("#manage");
      await page.setInputFiles("#import", await download.path());
      await page.locator("#library").waitFor({ state: "hidden" });
      await page.locator("#save:enabled").waitFor();
    }
  }
  await page.selectOption("#mode", { index: 1 });
  await page.locator("#pick").press("Home");
  await page.click("#view");
  await page.fill("[name=mass]", "20");
  assert.ok(await page.isVisible("#stale"));
  assert.ok(await page.isVisible("#plane"));
  assert.ok(await page.isDisabled("#json"));
  await page.click("#brief button");
  await page.waitForFunction(() =>
    document.querySelector("#status").textContent.includes("Increase span"),
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
