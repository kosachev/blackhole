const TARGETS = [
  { entry: "./apps/userscripts/amo/amo.ts", outfile: "gerda_userscript.js" },
  { entry: "./apps/userscripts/gerda-msk/gerda-msk.ts", outfile: "shop_userscript.js" },
  {
    entry: "./apps/userscripts/gerdacollection/gerdacollection.ts",
    outfile: "gerdacollection_userscript.js",
  },
];

const HTML_APPS = [
  {
    entry: "./apps/db-ui/main.tsx",
    template: "./apps/db-ui/index.html",
    outfile: "db-ui.html",
  },
];

const OUT_DIR = "./public";

const backendArg = Bun.argv.find((arg) => arg.startsWith("--backend="));
const backendBase = backendArg ? backendArg.split("=")[1] : "http://localhost:6969";

if (!backendBase.startsWith("http")) {
  console.error(`❌ Invalid BACKEND_BASE provided: "${backendBase}". It must start with 'http'.`);
  process.exit(1);
}

console.log(`🚀 Starting build`);

const buildTasks = TARGETS.map(async (target) => {
  const result = await Bun.build({
    entrypoints: [target.entry],
    outdir: OUT_DIR,
    naming: target.outfile,
    target: "browser",
    minify: false,
    define: {
      "process.env.BACKEND_BASE": JSON.stringify(backendBase),
    },
  });

  if (!result.success) {
    console.error(`❌ Build failed for ${target.entry}:`);
    for (const message of result.logs) {
      console.error(message);
    }
    process.exit(1);
  }

  return target.outfile;
});

async function buildHtmlApp(app: (typeof HTML_APPS)[number]): Promise<string> {
  const result = await Bun.build({
    entrypoints: [app.entry],
    target: "browser",
    minify: true,
  });
  if (!result.success) {
    throw new Error(`Build failed for ${app.entry}:\n${result.logs.join("\n")}`);
  }
  const scriptOutput = result.outputs.find((output) => output.kind === "entry-point" || output.path.endsWith(".js"));
  if (!scriptOutput) {
    throw new Error(`Build for ${app.entry} produced no JS output`);
  }
  const cssOutputs = result.outputs.filter((output) => output.path.endsWith(".css"));
  const [template, script, ...cssParts] = await Promise.all([
    Bun.file(app.template).text(),
    scriptOutput.text(),
    ...cssOutputs.map((output) => output.text()),
  ]);
  const css = cssParts.join("\n");
  const html = template
    .replace("<!-- APP_STYLE -->", () => `<style>${css.replaceAll("</style", "<\\/style")}</style>`)
    .replace(
      "<!-- APP_SCRIPT -->",
      () => `<script type="module">${script.replaceAll("</script", "<\\/script")}</script>`,
    );
  await Bun.write(`${OUT_DIR}/${app.outfile}`, html);
  return app.outfile;
}

for (const app of HTML_APPS) {
  buildTasks.push(buildHtmlApp(app));
}

try {
  const builtFiles = await Promise.all(buildTasks);
  console.log(`✅ Build successful! Created:`);
  builtFiles.forEach((f) => console.log(`    ${OUT_DIR}/${f}`));
} catch (e) {
  console.error("❌ Unexpected error during build:", e);
  process.exit(1);
}
