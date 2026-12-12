import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const SUPABASE_CLI = path.join(
  path.dirname(require.resolve("supabase/package.json")),
  "dist",
  "supabase.js",
);

function runSupabase(args, options = {}) {
  return spawnSync(process.execPath, [SUPABASE_CLI, ...args], {
    encoding: "utf8",
    ...options,
  });
}

function isLocalSupabaseRunning() {
  const probe = runSupabase(["status", "--output", "json"], {
    stdio: "pipe",
  });
  return probe.status === 0;
}

function stripLeadingTrivia(sql) {
  let i = 0;
  while (i < sql.length) {
    if (/\s/.test(sql[i])) {
      i += 1;
      continue;
    }
    if (sql.startsWith("--", i)) {
      const nl = sql.indexOf("\n", i);
      i = nl === -1 ? sql.length : nl + 1;
      continue;
    }
    if (sql.startsWith("/*", i)) {
      const end = sql.indexOf("*/", i + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }
    break;
  }
  return i;
}

function stripTrailingTrivia(sql) {
  let end = sql.length;
  while (end > 0) {
    if (/\s/.test(sql[end - 1])) {
      end -= 1;
      continue;
    }
    if (end >= 2 && sql.slice(end - 2, end) === "*/") {
      const start = sql.lastIndexOf("/*", end - 2);
      if (start !== -1) {
        end = start;
        continue;
      }
    }
    const lineStart = sql.lastIndexOf("\n", end - 1) + 1;
    const line = sql.slice(lineStart, end).trim();
    if (line.startsWith("--")) {
      end = lineStart;
      continue;
    }
    break;
  }
  return end;
}

function extractTransactionBody(rawSql, filePath) {
  const sql = rawSql.replace(/^\uFEFF/, "");
  const startIdx = stripLeadingTrivia(sql);
  const beginMatch = /^BEGIN\s*;/i.exec(sql.slice(startIdx));
  if (!beginMatch) {
    throw new Error(
      `${filePath}: harus diawali dengan transaksi standar 'BEGIN;'.`,
    );
  }
  const bodyStart = startIdx + beginMatch[0].length;

  const endIdx = stripTrailingTrivia(sql);
  const tailSlice = sql.slice(bodyStart, endIdx);
  const rollbackMatch = /(?:^|[\s;])(ROLLBACK\s*;)$/i.exec(tailSlice);
  if (!rollbackMatch) {
    throw new Error(
      `${filePath}: harus diakhiri dengan transaksi standar 'ROLLBACK;'.`,
    );
  }
  const bodyEnd = endIdx - rollbackMatch[1].length;
  return sql.slice(bodyStart, bodyEnd).trim();
}

function uniqueDollarTag(body) {
  let tag = `$pgtap_body_${crypto.randomBytes(6).toString("hex")}$`;
  while (body.includes(tag)) {
    tag = `$pgtap_body_${crypto.randomBytes(6).toString("hex")}$`;
  }
  return tag;
}

function parseQueryJson(stdout) {
  const firstBrace = stdout.indexOf("{");
  const lastBrace = stdout.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error(`Keluaran JSON supabase db query tidak valid:\n${stdout}`);
  }
  return JSON.parse(stdout.slice(firstBrace, lastBrace + 1));
}

function runRemoteTests() {
  const testsDir = path.resolve(process.cwd(), "supabase", "tests");
  if (!fs.existsSync(testsDir)) {
    console.error("Direktori supabase/tests tidak ditemukan.");
    process.exit(1);
  }

  const testFiles = fs
    .readdirSync(testsDir)
    .filter((name) => name.endsWith(".test.sql"))
    .sort()
    .map((name) => path.join(testsDir, name));

  if (testFiles.length === 0) {
    console.error("Tidak ada berkas uji *.test.sql di supabase/tests.");
    process.exit(1);
  }

  const extResult = runSupabase(
    [
      "db",
      "query",
      "--remote",
      "--yes",
      "--output",
      "json",
      "CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;",
    ],
    { stdio: "pipe" },
  );

  if (extResult.status !== 0) {
    console.error("Gagal memasang ekstensi pgtap pada staging:");
    if (extResult.stdout) console.error(extResult.stdout);
    if (extResult.stderr) console.error(extResult.stderr);
    process.exit(extResult.status ?? 1);
  }

  let hasFailures = false;

  for (const filePath of testFiles) {
    const relPath = path.relative(process.cwd(), filePath);
    const rawSql = fs.readFileSync(filePath, "utf8");
    const body = extractTransactionBody(rawSql, relPath);
    const tag = uniqueDollarTag(body);

    const wrappedSql = `BEGIN;
CREATE OR REPLACE FUNCTION pg_temp._run_tap()
RETURNS TABLE(plan integer, passed integer, failed integer, ran integer)
LANGUAGE plpgsql
AS $pgtap_fn$
DECLARE
  v_plan integer;
  v_failed integer;
  v_curr integer;
BEGIN
  BEGIN
    EXECUTE ${tag}
      SET LOCAL search_path = extensions, public, auth;
      ${body}
    ${tag};
    RESET ROLE;
    SELECT t.value INTO v_plan FROM pg_temp.__tcache__ t WHERE t.label = 'plan';
    SELECT t.value INTO v_failed FROM pg_temp.__tcache__ t WHERE t.label = 'failed';
    SELECT t.value INTO v_curr FROM pg_temp.__tcache__ t WHERE t.label = 'curr_test';
    RAISE SQLSTATE 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN
    NULL;
  END;

  IF v_plan IS NULL THEN
    RAISE EXCEPTION 'pgTAP_NO_PLAN: plan() was not called';
  END IF;
  IF COALESCE(v_failed, 0) > 0 THEN
    RAISE EXCEPTION 'pgTAP_FAILED: % test(s) failed out of %', v_failed, COALESCE(v_curr, 0);
  END IF;
  IF COALESCE(v_curr, 0) <> v_plan THEN
    RAISE EXCEPTION 'pgTAP_PLAN_MISMATCH: planned % tests but ran %', v_plan, COALESCE(v_curr, 0);
  END IF;

  RETURN QUERY SELECT v_plan, v_curr - COALESCE(v_failed, 0), COALESCE(v_failed, 0), v_curr;
END;
$pgtap_fn$;
SELECT * FROM pg_temp._run_tap();
ROLLBACK;
`;

    const tempFile = path.join(
      os.tmpdir(),
      `loyalty-db-test-${crypto.randomUUID()}.sql`,
    );

    try {
      fs.writeFileSync(tempFile, wrappedSql, "utf8");
      const queryResult = runSupabase(
        [
          "db",
          "query",
          "--remote",
          "--yes",
          "--output",
          "json",
          "--file",
          tempFile,
        ],
        { stdio: "pipe" },
      );

      if (queryResult.status !== 0) {
        hasFailures = true;
        console.error(`FAIL ${relPath}`);
        if (queryResult.stdout) console.error(queryResult.stdout.trim());
        if (queryResult.stderr) console.error(queryResult.stderr.trim());
        continue;
      }

      const parsed = parseQueryJson(queryResult.stdout ?? "");
      const summary = Array.isArray(parsed.rows) ? parsed.rows[0] : undefined;
      if (
        !summary ||
        typeof summary.plan !== "number" ||
        summary.plan <= 0 ||
        summary.failed !== 0 ||
        summary.ran !== summary.plan
      ) {
        hasFailures = true;
        console.error(`FAIL ${relPath}: ringkasan TAP tidak valid`, summary);
        continue;
      }

      console.log(
        `PASS ${relPath} (${summary.passed}/${summary.plan} assertions passed)`,
      );
    } finally {
      fs.rmSync(tempFile, { force: true });
    }
  }

  if (hasFailures) {
    process.exit(1);
  }
}

if (isLocalSupabaseRunning()) {
  const localResult = runSupabase(["test", "db"], { stdio: "inherit" });
  process.exit(localResult.status ?? 1);
}

runRemoteTests();
