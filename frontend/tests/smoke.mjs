// Run npm run smoke with the seeded API, local Next server and Chrome running/installed.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 130));
  });
  const button = (name) => page.getByRole("button", { name }).first();
  const tab = (name) => page.getByRole("tab", { name }).click();
  await page.goto("http://localhost:3000");
  await page.locator(".tunnel canvas").waitFor();
  await button("Pause").click();
  await button("Resume").click();
  await button("Fullscreen").click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await button(/Hide Copilot/).click();
  await button(/Open Copilot/).click();
  const slider = page.getByLabel("Reynolds number");
  await slider.press("ArrowRight");
  await slider.press("ArrowRight");
  await page.getByText("Re 270,000").first().waitFor();
  await tab("2D Polars");
  await page.locator(".scatterlayer .point").nth(10).hover({ force: true });
  await page.locator(".hovertext").nth(2).waitFor();
  await tab("Wing sizing");
  await button(/Calculate Wing/).click();
  await page.getByText(/Wing Area \(S\)/).waitFor();
  await tab("3D Studio");
  await button("Save draft").click();
  await page.locator("#studio-span").fill("180");
  await button("Load draft").click();
  assert.equal(await page.locator("#studio-span").inputValue(), "200");
  await page.locator("#studio-prop-eff").fill("0.98");
  assert(
    await page
      .locator("#studio-prop-eff")
      .evaluate((n) => n.validity.rangeOverflow),
  );
  await page.locator("#studio-prop-eff").fill("0.65");
  await button(/Run 3D VLM/).click();
  await page.locator("canvas.orbit").waitFor();
  await page.getByLabel("Surface mode").selectOption("Wireframe");
  await button(/^Top$/).click();
  await button("Mission Brief").click();
  await page.getByLabel("span adjustment").press("ArrowLeft");
  assert(await button(/Report \(/).isDisabled());
  assert(await button(/XFLR5 \(/).isDisabled());
  await button(/Run 3D VLM/).click();
  await button(/Pin baseline/).click();
  await button(/Run Trade Study/).click();
  await page.locator(".orbit.pair").waitFor();
  await button("Overlay").click();
  for (const width of [375, 390, 430, 768, 1024, 1280, 1440, 1920, 844]) {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 910 });
    for (const name of ["3D Studio", "Wing sizing", "2D Polars", "Geometry"]) {
      await tab(name);
      await page.waitForTimeout(300);
      const excess = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            "body,.workspace,.topbar,.views,.feed,.instrument",
          ),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => [el.className, el.scrollWidth - el.clientWidth]),
      );
      assert.deepEqual(
        excess,
        [],
        width + " " + name + " " + JSON.stringify(excess),
      );
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS: controls, polar linking, sizing, draft, solver, export guards, trade study and nine viewports",
  );
} finally {
  await browser.close();
}
