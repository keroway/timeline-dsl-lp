import { PRODUCTION_ORIGIN } from "../src/lib/site.ts";
import {
  HREFLANG_PATHS,
  JSONLD_TARGETS,
  OG_IMAGE_TARGETS,
  STARLIGHT_OG_IMAGE_TARGETS,
} from "./lib/site-routes.mjs";
import {
  assertContentType,
  assertIncludes,
  assertStatus,
  DEFAULT_BASE_URL,
  findCanonicalProblems,
  findHeadMetadataProblems,
  findHreflangProblems,
  findJsonLdProblems,
  findLlmsBodyProblems,
  findMissingSitemapPaths,
  findOgImageProblems,
  findPngProblems,
  findSitemapProblems,
  get,
  normalizeBaseUrl,
  parseArgs,
} from "./lib/smoke-helpers.mjs";

const args = parseArgs(process.argv.slice(2));
const baseUrl = normalizeBaseUrl(
  args.baseUrl ?? process.env.SEO_BASE_URL ?? DEFAULT_BASE_URL
);

await smokeSeo(baseUrl);

// 配信された OG 画像の本文が有効な 1200x630 PNG であることを確認する（#890）。
async function assertPngBody(response, label) {
  const bytes = new Uint8Array(await response.arrayBuffer());
  const problems = findPngProblems(bytes, 1200, 630);
  if (problems.length > 0) {
    throw new Error(`${label} ${problems.join(" / ")}`);
  }
}

async function smokeSeo(rootUrl) {
  for (const path of HREFLANG_PATHS) {
    const res = await get(`${rootUrl}${path}`);
    assertStatus(res, path);
    const html = await res.text();
    // href は Astro.site（本番 origin）で出力されるため、preview origin とは比較しない。
    const problems = [
      ...findHreflangProblems(html, path, PRODUCTION_ORIGIN),
      ...findCanonicalProblems(html, path, PRODUCTION_ORIGIN),
      ...findHeadMetadataProblems(html),
    ];
    if (problems.length > 0) {
      throw new Error(`${path} ${problems.join(" / ")}`);
    }
  }
  console.log(
    `hreflang: 3 links and their hrefs confirmed on ${HREFLANG_PATHS.length} pages. ✓`
  );
  console.log(
    `canonical / og:url: self URL confirmed on ${HREFLANG_PATHS.length} pages. ✓`
  );
  console.log(
    `title / meta description: exactly one non-empty each on ${HREFLANG_PATHS.length} pages. ✓`
  );

  for (const { path, required } of JSONLD_TARGETS) {
    const res = await get(`${rootUrl}${path}`);
    assertStatus(res, path);
    const html = await res.text();
    const problems = findJsonLdProblems(html, required);
    if (problems.length > 0) {
      throw new Error(`${path} JSON-LD: ${problems.join(" / ")}`);
    }
  }
  console.log(
    `JSON-LD: required @type tokens confirmed on ${JSONLD_TARGETS.length} pages. ✓`
  );

  // OG 画像メタの整合（DESIGN.md §9）: ページ種別ごとに専用 PNG を参照し（#308/#309）、
  // type は実体（PNG）に追従、width/height は 1200x630 固定。ja/en は同一種別で同じ画像。
  for (const { path, image } of OG_IMAGE_TARGETS) {
    const res = await get(`${rootUrl}${path}`);
    assertStatus(res, path);
    const html = await res.text();
    // og:image の content は Astro.site（本番 origin）で出力されるため、preview origin に
    // 依存しないようパス部分の一致で検証する（origin 結合を避ける）。
    const ogImage = findOgImageProblems(html, image);
    if (ogImage.problems.length > 0) {
      throw new Error(`${path} ${ogImage.problems.join(" / ")}`);
    }
    assertIncludes(
      html,
      'property="og:image:type" content="image/png"',
      `${path} must declare og:image:type=image/png`
    );
    assertIncludes(
      html,
      'property="og:image:width" content="1200"',
      `${path} must include og:image:width=1200`
    );
    assertIncludes(
      html,
      'property="og:image:height" content="630"',
      `${path} must include og:image:height=630`
    );
    // meta から抽出した参照先 PNG が実際に 200 / image/png で配信されることも確認する。
    const imageRes = await get(`${rootUrl}${ogImage.path}`);
    assertStatus(imageRes, ogImage.path);
    assertContentType(imageRes, image, ["image/png"]);
    await assertPngBody(imageRes, image);

    // og:locale / og:locale:alternate は SocialMeta.astro を使う LP 系ページ（OG_IMAGE_TARGETS
    // と同一スコープ）でのみ、ページの locale と逆向きのペアで 1 つずつ出力される想定
    // （DESIGN.md §9）。Starlight が自前で OGP を出力する docs ページは別パイプラインなので対象外。
    const isEnglish = path === "/en" || path.startsWith("/en/");
    const [expectedLocale, expectedAlternate] = isEnglish
      ? ["en_US", "ja_JP"]
      : ["ja_JP", "en_US"];
    assertIncludes(
      html,
      `property="og:locale" content="${expectedLocale}"`,
      `${path} must include og:locale=${expectedLocale}`
    );
    assertIncludes(
      html,
      `property="og:locale:alternate" content="${expectedAlternate}"`,
      `${path} must include og:locale:alternate=${expectedAlternate}`
    );
  }
  console.log(
    `og:image: per-page PNG + type + 1200x630 dimensions confirmed on ${OG_IMAGE_TARGETS.length} pages. ✓`
  );
  console.log(
    `og:locale / og:locale:alternate: reciprocal pair confirmed on ${OG_IMAGE_TARGETS.length} pages. ✓`
  );

  // Starlight docs は SocialMeta.astro を使わず StarlightHead.astro が og:image を出力する
  // 別パイプラインなので、og:locale の形式差（Starlight は "ja"/"en"、SocialMeta は
  // "ja_JP"/"en_US"）を踏まえて og:image 系のみを確認する。
  for (const { path, image } of STARLIGHT_OG_IMAGE_TARGETS) {
    const res = await get(`${rootUrl}${path}`);
    assertStatus(res, path);
    const html = await res.text();
    const ogImage = findOgImageProblems(html, image);
    if (ogImage.problems.length > 0) {
      throw new Error(`${path} ${ogImage.problems.join(" / ")}`);
    }
    assertIncludes(
      html,
      'property="og:image:type" content="image/png"',
      `${path} must declare og:image:type=image/png`
    );
    assertIncludes(
      html,
      'property="og:image:width" content="1200"',
      `${path} must include og:image:width=1200`
    );
    assertIncludes(
      html,
      'property="og:image:height" content="630"',
      `${path} must include og:image:height=630`
    );
    const imageRes = await get(`${rootUrl}${ogImage.path}`);
    assertStatus(imageRes, ogImage.path);
    assertContentType(imageRes, image, ["image/png"]);
    await assertPngBody(imageRes, image);
  }
  console.log(
    `og:image (Starlight docs): per-page PNG + type + 1200x630 dimensions confirmed on ${STARLIGHT_OG_IMAGE_TARGETS.length} pages. ✓`
  );

  // llms.txt / llms-full.txt / 各ページの .md 出力（starlight-llms-txt）が
  // 実際に配信されていることを確認する（starlight-authoring skill §4 が
  // 「CI では明示アサートしていないため目視確認」と自己申告していた項目）。
  const llmsTxtRes = await get(`${rootUrl}/llms.txt`);
  assertStatus(llmsTxtRes, "/llms.txt");
  const llmsFullRes = await get(`${rootUrl}/llms-full.txt`);
  assertStatus(llmsFullRes, "/llms-full.txt");
  const llmsSmallRes = await get(`${rootUrl}/llms-small.txt`);
  assertStatus(llmsSmallRes, "/llms-small.txt");
  const llmsSmallBody = await llmsSmallRes.text();
  // 本文消失・エラーページ化を検知する（#886）。必須文字列は正常な生成物から選んだ安定値。
  for (const [path, body, required] of [
    [
      "/llms.txt",
      await llmsTxtRes.text(),
      ["# Timeline DSL", "llms-full.txt", "llms-small.txt"],
    ],
    [
      "/llms-full.txt",
      await llmsFullRes.text(),
      ["This is the full developer documentation", "# 概要"],
    ],
    [
      "/llms-small.txt",
      llmsSmallBody,
      ["This is the abridged developer documentation", "# 概要"],
    ],
  ]) {
    const problems = findLlmsBodyProblems(body, required);
    if (problems.length > 0) {
      throw new Error(`${path} body is invalid: ${problems.join("; ")}`);
    }
  }
  // astro.config.mjs の starlightLlmsTxt({ exclude: [...] }) は llms-small.txt
  // （要約版）にのみ適用される。deployment ページの見出しが漏れていないことを
  // 確認し、exclude 設定のリグレッションを検知する。
  if (llmsSmallBody.includes("# サイトのデプロイ")) {
    throw new Error(
      "/llms-small.txt must not include the excluded docs/deployment page (# サイトのデプロイ)"
    );
  }
  if (llmsSmallBody.includes("# Site Deployment")) {
    throw new Error(
      "/llms-small.txt must not include the excluded en/docs/deployment page (# Site Deployment)"
    );
  }
  const docsMdRes = await get(`${rootUrl}/docs/quick-start.md`);
  assertStatus(docsMdRes, "/docs/quick-start.md");
  const docsMdBody = await docsMdRes.text();
  assertIncludes(
    docsMdBody,
    "title:",
    "/docs/quick-start.md must include frontmatter title"
  );
  console.log(
    "llms.txt / llms-full.txt / llms-small.txt / docs *.md: served. ✓"
  );

  const robotsRes = await get(`${rootUrl}/robots.txt`);
  assertStatus(robotsRes, "/robots.txt");
  const robotsBody = await robotsRes.text();
  assertIncludes(
    robotsBody,
    "User-agent: *",
    "robots.txt must list User-agent: *"
  );
  assertIncludes(
    robotsBody,
    "Sitemap:",
    "robots.txt must include a Sitemap line"
  );
  assertIncludes(
    robotsBody,
    `Sitemap: ${PRODUCTION_ORIGIN}/sitemap-index.xml`,
    "robots.txt Sitemap must point to the production origin's sitemap-index.xml"
  );
  console.log("robots.txt: served with User-agent / Sitemap entries. ✓");

  await smokeSitemap(rootUrl);
}

// robots.txt が指すインデックスと子サイトマップの実体を確認する（#1036）。
// loc は本番 origin で出力されるため、取得はパスを preview origin に付け替える。
async function smokeSitemap(rootUrl) {
  const readSitemap = async (path, root) => {
    const res = await get(`${rootUrl}${path}`);
    assertStatus(res, path);
    const { problems, locs } = findSitemapProblems(
      await res.text(),
      root,
      PRODUCTION_ORIGIN
    );
    if (problems.length > 0) {
      throw new Error(`${path} ${problems.join(" / ")}`);
    }
    return locs;
  };

  const urls = [];
  for (const child of await readSitemap("/sitemap-index.xml", "sitemapindex")) {
    urls.push(...(await readSitemap(new URL(child).pathname, "urlset")));
  }
  const missing = findMissingSitemapPaths(
    urls,
    HREFLANG_PATHS,
    PRODUCTION_ORIGIN
  );
  if (missing.length > 0) {
    throw new Error(`sitemap is missing catalog pages: ${missing.join(", ")}`);
  }
  console.log(
    `sitemap: ${HREFLANG_PATHS.length} catalog pages listed under the production origin. ✓`
  );
}
