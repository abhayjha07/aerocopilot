import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url());
  });
  await page.goto(
    process.env.PAGES_URL || "http://localhost:8769/aerocopilot/",
  );
  const tab = (name) => page.getByRole("tab", { name }).click();
  await page.locator(".tunnel canvas").waitFor();
  await page.locator(".aurora-canvas").waitFor();
  await page.waitForTimeout(900);
  const glow = page.locator(".aurora-canvas");
  const first = await glow.screenshot();
  await page.waitForTimeout(700);
  assert.ok(!first.equals(await glow.screenshot()), "Sky did not animate");
  await page.screenshot({ path: "/tmp/ac-pages.png" });
  await tab("2D Polars");
  await page.locator(".scatterlayer .point").first().waitFor();
  await tab("Wing sizing");
  await page.getByRole("button", { name: /Calculate Wing/ }).click();
  await page.getByText(/Wing Area \(S\)/).waitFor();
  await tab("3D Studio");
  await page.getByText("Load VLM result").first().click();
  await page.locator("canvas.orbit").waitFor();
  await page.locator(".flight-link").click();
  await page.frameLocator("iframe").locator("#stats b").first().waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS: Aurora, Geometry, Polars, wing sizing, 3D Studio, Flight Lab",
  );
} finally {
  await browser.close();
}
