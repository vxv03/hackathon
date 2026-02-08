const { chromium } = require("playwright");
const fs = require("fs");

const URL = "https://www.aclfestival.com/schedule";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  await page.goto(URL, { waitUntil: "networkidle" });

  const schedules = await page.$$eval("#schedule .schedule_image-wrap", (wraps) =>
    wraps
      .map((w) => {
        const day = w.getAttribute("weekend-day-name");
        const img = w.querySelector("img");
        const url = img?.currentSrc || img?.src;
        return day && url ? { day, url } : null;
      })
      .filter(Boolean)
  );

  await browser.close();

  console.log(schedules);
  fs.writeFileSync("schedule_images.json", JSON.stringify(schedules, null, 2));
})();
