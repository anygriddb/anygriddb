import { expect, test } from "./journey";
import {
  accessibilityViolations,
  signUpWithTable,
  watchPolicy,
} from "./setup.ts";

// Three accounts made: an address of their own, out of the bucket of
// sign-ups the other journeys share.
test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.110" } });

test("a first grid with rows walks the product tour once", async ({ page }) => {
  const blocked = watchPolicy(page);
  await signUpWithTable(page, "Tour User", { productTour: true });

  const tour = page.getByRole("dialog", { name: "Product tour" });
  await expect(tour).toHaveCount(0);

  await page.getByRole("button", { name: "Add a row", exact: true }).click();
  await expect(tour).toBeVisible();
  await expect(tour).toContainText("Your bases");
  await expect(tour).toContainText("1 of 5");
  expect(await accessibilityViolations(page)).toEqual([]);

  await tour.getByRole("button", { name: "Next" }).click();
  await expect(tour).toContainText("Views");
  await expect(tour).toContainText("2 of 5");

  for (let step = 2; step < 5; step += 1) {
    await tour.getByRole("button", { name: "Next" }).click();
  }
  await expect(tour).toContainText("5 of 5");
  await tour.getByRole("button", { name: "Finish" }).click();
  await expect(tour).toHaveCount(0);

  // The grid tips may show after the tour; the tour itself does not return.
  await page.reload();
  await page.getByRole("grid").waitFor();
  await expect(tour).toHaveCount(0);
  expect(blocked).toEqual([]);
});

test("skip ends the product tour for this browser", async ({ page }) => {
  await signUpWithTable(page, "Skip Tour", { productTour: true });
  await page.getByRole("button", { name: "Add a row", exact: true }).click();
  const tour = page.getByRole("dialog", { name: "Product tour" });
  await expect(tour).toBeVisible();
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour).toHaveCount(0);
  await page.reload();
  await page.getByRole("grid").waitFor();
  await expect(tour).toHaveCount(0);
});

test("Escape ends the product tour for this browser", async ({ page }) => {
  await signUpWithTable(page, "Escape Tour", { productTour: true });
  await page.getByRole("button", { name: "Add a row", exact: true }).click();
  const tour = page.getByRole("dialog", { name: "Product tour" });
  await expect(tour).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tour).toHaveCount(0);
  await page.reload();
  await page.getByRole("grid").waitFor();
  await expect(tour).toHaveCount(0);
});
