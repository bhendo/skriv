import {
  test,
  expect,
  MOD,
  changeFileOnDisk,
  getDialogs,
  getMockWrites,
  openFiles,
  type TauriMockConfig,
} from "../fixtures";

// #180: markdown in S3 opens read-only through File › Open from S3….
const PLAN = "s3://notes-bucket/team/plan.md";
const IDEAS = "s3://notes-bucket/team/ideas.md";
const TEAM_FILES = [
  { name: "ideas.md", path: IDEAS },
  { name: "plan.md", path: PLAN },
];

const S3: TauriMockConfig = {
  s3Buckets: ["notes-bucket"],
  folders: {
    "s3://notes-bucket/": { folders: [{ name: "team", path: "s3://notes-bucket/team/" }] },
    "s3://notes-bucket/team/": { files: TEAM_FILES },
  },
  fileContents: { [PLAN]: "# Plan\n\nShip it.\n" },
};

// #185: a policy may allow listing a prefix and not the bucket's root. The
// tree stays on what it can show.
test("the Files tree stays put when the folder above can't be listed", async ({
  page,
  loadApp,
}) => {
  await loadApp({
    ...S3,
    openedFile: PLAN,
    folders: { ...S3.folders, "s3://notes-bucket/": { error: "AccessDenied" } },
  });
  await openFiles(page);
  const sidebar = page.locator(".sidebar");
  await expect(sidebar.getByRole("treeitem", { name: "plan.md" })).toHaveClass(/active/);

  await sidebar.getByRole("button", { name: "Show the folder above" }).click();

  await expect(sidebar.getByRole("alert")).toHaveText("AccessDenied");
  await expect(sidebar.getByRole("heading", { name: "team" })).toBeVisible();
  await expect(sidebar.getByRole("treeitem", { name: "plan.md" })).toHaveClass(/active/);
});

test.describe("Open from S3", () => {
  test("browses to an object and opens it in this blank window", async ({ page, loadApp }) => {
    await loadApp(S3);

    await page.keyboard.press(`${MOD}+Shift+o`);
    const dialog = page.getByRole("dialog", { name: "Open from S3" });
    await dialog.getByRole("button", { name: "notes-bucket/" }).click();
    await dialog.getByRole("button", { name: "team/" }).click();
    await dialog.getByRole("button", { name: "plan.md" }).click();

    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".cm-content")).toContainText("Ship it.");
  });

  test.describe("an open S3 document", () => {
    test.beforeEach(async ({ page, loadApp }) => {
      await loadApp({ ...S3, openedFile: PLAN });
      await expect(page.locator(".cm-content")).toContainText("Ship it.");
    });

    test("can't be edited, and is never saved", async ({ page }) => {
      await page.locator(".cm-line", { hasText: "Ship it." }).click();
      await page.keyboard.press("End");
      await page.keyboard.type(" Typed.");
      await page.keyboard.press(`${MOD}+b`);
      await page.keyboard.press(`${MOD}+s`);

      await expect(page.locator(".cm-content")).not.toContainText("Typed.");
      expect(await getMockWrites(page)).toEqual([]);
    });

    test("lists its folder in the Files panel", async ({ page }) => {
      await openFiles(page);
      const sidebar = page.locator(".sidebar");
      await expect(sidebar.getByRole("heading", { name: "team" })).toBeVisible();
      await expect(sidebar.getByRole("treeitem", { name: "ideas.md" })).toBeVisible();
      await expect(sidebar.getByRole("treeitem", { name: "plan.md" })).toHaveClass(/active/);
    });

    // #183: the bucket list and the profile stay in Open from S3.
    test("moves the Files tree up to the bucket's root, and no further", async ({ page }) => {
      await openFiles(page);
      const sidebar = page.locator(".sidebar");
      const up = sidebar.getByRole("button", { name: "Show the folder above" });

      await up.click();
      await expect(sidebar.getByRole("heading", { name: "notes-bucket" })).toBeVisible();
      await expect(up).toHaveCount(0);

      // The prefix it came from is a folder of the bucket, still open (#185)
      await expect(sidebar.getByRole("treeitem", { name: "team" })).toHaveAttribute(
        "aria-expanded",
        "true"
      );
      await expect(sidebar.getByRole("treeitem", { name: "plan.md" })).toHaveClass(/active/);
    });

    test("reloads when the object changes in S3", async ({ page }) => {
      await changeFileOnDisk(page, PLAN, "# Plan\n\nShipped.\n");
      await expect(page.locator(".cm-content")).toContainText("Shipped.");
    });

    test("Save As offers a local copy named like the object", async ({ page }) => {
      await page.keyboard.press(`${MOD}+Shift+s`);
      await expect.poll(() => getDialogs(page)).toEqual([{ kind: "save", defaultPath: "plan.md" }]);
    });
  });
});
