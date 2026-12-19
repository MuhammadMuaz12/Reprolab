import { expect, test } from "@playwright/test";
import path from "node:path";

test("researcher imports data, runs, reproduces, verifies, and exports", async ({ page }) => {
  const projectTitle = `Browser workflow ${Date.now()}`;
  let projectId: string | undefined;

  try {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /Good research is reproducible/ })).toBeVisible();
    await page.getByRole("button", { name: "New research project" }).click();
    await page.locator('input[name="title"]').fill(projectTitle);
    await page.locator('textarea[name="research_question"]').fill("Can two classes be separated from measured features?");
    await page.getByRole("button", { name: "Create project", exact: true }).click();
    await expect(page.getByText("Research project created.")).toBeVisible();
    const projectResponse = await page.request.get("http://127.0.0.1:8100/api/projects");
    const projects = await projectResponse.json();
    projectId = projects.find((project: { title: string }) => project.title === projectTitle)?.id;
    expect(projectId).toBeTruthy();

    await page.getByRole("button", { name: "Datasets" }).click();
    await page.getByRole("button", { name: "Import CSV" }).click();
    await page.locator('input[name="file"]').setInputFiles(
      path.resolve(__dirname, "../../examples/classification.csv"),
    );
    await page.locator('input[name="source"]').fill("Synthetic ReproLab example fixture");
    await page.getByRole("button", { name: "Import dataset" }).click();
    await expect(page.getByText("Dataset imported. The original file is retained unchanged.")).toBeVisible();
    await expect(page.getByText("classification.csv")).toBeVisible();

    await page.getByRole("button", { name: "Experiments" }).click();
    await page.getByRole("button", { name: "New experiment" }).click();
    await page.locator('input[name="name"]').fill("Logistic regression browser test");
    await page.locator('select[name="target_column"]').selectOption("label");
    await page.locator('select[name="algorithm"]').selectOption("logistic_regression");
    await page.locator('input[name="random_seed"]').fill("42");
    await page.locator('input[name="test_size"]').fill("0.2");
    await page.getByRole("button", { name: "Save configuration" }).click();
    await expect(page.getByRole("heading", { name: "Logistic regression browser test" })).toBeVisible();

    await page.getByRole("button", { name: "Run experiment" }).click();
    await expect(page.getByText("Latest measured results")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("Confusion matrix")).toBeVisible();
    await page.getByRole("button", { name: "Reproduce" }).click();
    await expect(page.getByText("Reproduction run completed and saved.")).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByText("Verification completed: verified.")).toBeVisible();
    await page.getByRole("button", { name: "Show verification details" }).click();
    await expect(page.getByText("Absolute difference")).toBeVisible();
    await expect(page.getByText("Dataset matches")).toBeVisible();

    await page.getByRole("button", { name: "Reports" }).click();
    for (const format of ["PDF", "JSON", "CSV"]) {
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: format, exact: true }).click();
      expect((await download).suggestedFilename()).toContain(format === "CSV" ? "metrics" : "report");
    }

    await page.getByRole("button", { name: "Projects" }).click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: `Delete ${projectTitle}` }).click();
    await expect(page.getByText("No projects yet")).toBeVisible();
    projectId = undefined;
  } finally {
    if (projectId) {
      await page.request.delete(`http://127.0.0.1:8100/api/projects/${projectId}?confirm=true`);
    }
  }
});

test("mobile navigation and theme controls stay usable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Reports" }).click();
  await expect(page.getByRole("heading", { name: "Reports", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});
