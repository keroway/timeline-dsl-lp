import { crc32, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { DOCS_MD_PATHS } from "./site-routes.mjs";
import {
  assertContentType,
  findCanonicalProblems,
  findDocsMdProblems,
  findHeadMetadataProblems,
  findHreflangProblems,
  findJsonLdProblems,
  findLlmsBodyProblems,
  findMissingSitemapPaths,
  findOgImageProblems,
  findPngProblems,
  findSitemapProblems,
  findWasmFailureProblems,
  LLMS_FULL_REQUIRED,
  LLMS_SMALL_REQUIRED,
  parseArgs,
} from "./smoke-helpers.mjs";

describe("sitemap checks (#1036)", () => {
  const origin = "https://example.com";
  const urlset = (...locs) =>
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="x">${locs
      .map((loc) => `<url><loc>${loc}</loc></url>`)
      .join("")}</urlset>`;

  it("accepts an index and a urlset under the origin", () => {
    const index = `<sitemapindex><sitemap><loc>${origin}/sitemap-0.xml</loc></sitemap></sitemapindex>`;
    expect(findSitemapProblems(index, "sitemapindex", origin)).toEqual({
      problems: [],
      locs: [`${origin}/sitemap-0.xml`],
    });
    expect(
      findSitemapProblems(urlset(`${origin}/`), "urlset", origin).problems
    ).toEqual([]);
  });

  it.each([
    ["empty urlset", urlset()],
    ["HTML body", "<html><body>Not Found</body></html>"],
    ["truncated XML", `<urlset><url><loc>${origin}/</loc></url>`],
    ["url without loc", "<urlset><url></url></urlset>"],
    ["unexpected content", urlset(`${origin}/`).replace("<url>", "x<url>")],
    ["foreign origin", urlset("http://127.0.0.1:4321/")],
    ["relative loc", urlset("/docs/")],
    [
      "loc inside CDATA",
      `<urlset><url><![CDATA[<loc>${origin}/</loc>]]></url></urlset>`,
    ],
    [
      "unclosed element",
      `<urlset><url><broken><loc>${origin}/</loc></url></urlset>`,
    ],
    [
      "nested loc",
      `<urlset><url><image><loc>${origin}/</loc></image></url></urlset>`,
    ],
  ])("rejects %s", (_label, xml) => {
    expect(
      findSitemapProblems(xml, "urlset", origin).problems.length
    ).toBeGreaterThan(0);
  });

  it("reports catalog paths missing from the sitemap", () => {
    const { locs } = findSitemapProblems(
      urlset(`${origin}/docs/`),
      "urlset",
      origin
    );
    expect(
      findMissingSitemapPaths(locs, ["/docs/", "/en/docs/"], origin)
    ).toEqual(["/en/docs/"]);
  });
});

const REQ = ['"@type":"Organization"', '"@type":"WebPage"'];
const ld = (body) => `<script type="application/ld+json">${body}</script>`;

describe("parseArgs --base-url (#959)", () => {
  const options = { booleanFlags: ["browser"] };

  it.each([
    [["--base-url"]],
    [["--base-url="]],
    [["--base-url", ""]],
    [["--base-url", "--browser"]],
  ])("%j は値の指定ミスとして拒否する", (args) => {
    expect(() => parseArgs(args, options)).toThrow(
      "--base-url requires a non-empty value"
    );
  });

  it.each([
    [["--base-url", "https://example.com"]],
    [["--base-url=https://example.com"]],
  ])("%j は受理する", (args) => {
    expect(parseArgs(args, options).baseUrl).toBe("https://example.com");
  });

  it("省略時は未指定のままにする", () => {
    expect(parseArgs([], options).baseUrl).toBeUndefined();
  });
});

describe("assertContentType (#958)", () => {
  it.each([
    ["application/wasm-invalid", "application/wasm"],
    ["text/plain; note=application/wasm", "application/wasm"],
    ["image/png-extra", "image/png"],
  ])("%s は許可した型と部分一致しても拒否する", (value, expected) => {
    const response = new Response(null, { headers: { "Content-Type": value } });
    expect(() => assertContentType(response, "asset", [expected])).toThrow(
      "unexpected Content-Type"
    );
  });

  it.each([
    ["application/wasm", "application/wasm"],
    ["Text/HTML ; charset=utf-8", "text/html"],
    ["image/png", "image/png"],
  ])("%s はメディア型が一致すれば受理する", (value, expected) => {
    const response = new Response(null, { headers: { "Content-Type": value } });
    expect(() =>
      assertContentType(response, "asset", [expected])
    ).not.toThrow();
  });
});

describe("findHreflangProblems (#957)", () => {
  const ORIGIN = "https://example.com";
  const link = (lang, href) =>
    `<link rel="alternate" hreflang="${lang}"${href ? ` href="${href}"` : ""}/>`;
  const page = (ja, en, xDefault) =>
    link("ja", ja) + link("en", en) + link("x-default", xDefault);
  const JA = `${ORIGIN}/docs/`;
  const EN = `${ORIGIN}/en/docs/`;

  it.each(["/docs/", "/en/docs/"])("%s の正しいペアを受理する", (path) => {
    expect(findHreflangProblems(page(JA, EN, JA), path, ORIGIN)).toEqual([]);
  });

  it("全件 /wrong/ を拒否する", () => {
    const wrong = `${ORIGIN}/wrong/`;
    expect(
      findHreflangProblems(page(wrong, wrong, wrong), "/docs/", ORIGIN)
    ).toHaveLength(3);
  });

  it("日英逆転を拒否する", () => {
    expect(
      findHreflangProblems(page(EN, JA, JA), "/docs/", ORIGIN)
    ).toHaveLength(2);
  });

  it("href 欠落を拒否する", () => {
    expect(
      findHreflangProblems(page(JA, undefined, JA), "/docs/", ORIGIN)
    ).toEqual([`hreflang=en の href が (なし) です（期待 ${EN}）`]);
  });

  it("コメント内にしかないリンクは数えない", () => {
    expect(
      findHreflangProblems(`<!--${page(JA, EN, JA)}-->`, "/docs/", ORIGIN)
    ).toHaveLength(3);
  });
});

describe("findCanonicalProblems (#1029)", () => {
  const ORIGIN = "https://example.com";
  const canonical = (href) => `<link rel="canonical" href="${href}"/>`;
  const ogUrl = (content) => `<meta property="og:url" content="${content}"/>`;
  const page = (url) => canonical(url) + ogUrl(url);
  const JA = `${ORIGIN}/docs/`;
  const EN = `${ORIGIN}/en/docs/`;

  it.each([
    ["/docs/", JA],
    ["/en/docs/", EN],
  ])("%s が自身の URL を指せば受理する", (path, url) => {
    expect(findCanonicalProblems(page(url), path, ORIGIN)).toEqual([]);
  });

  it("英語ページが日本語 URL を指すと拒否する", () => {
    expect(findCanonicalProblems(page(JA), "/en/docs/", ORIGIN)).toEqual([
      `canonical が ${JA} です（期待 ${EN}）`,
      `og:url が ${JA} です（期待 ${EN}）`,
    ]);
  });

  it("両タグが同じ誤ったパスを指すと拒否する", () => {
    expect(
      findCanonicalProblems(page(`${ORIGIN}/wrong/`), "/docs/", ORIGIN)
    ).toHaveLength(2);
  });

  it("欠落を拒否する", () => {
    expect(findCanonicalProblems("", "/docs/", ORIGIN)).toEqual([
      "canonical が 0 個です",
      "og:url が 0 個です",
    ]);
  });

  it("重複を拒否する", () => {
    expect(
      findCanonicalProblems(page(JA) + page(JA), "/docs/", ORIGIN)
    ).toEqual(["canonical が 2 個です", "og:url が 2 個です"]);
  });
});

describe("findHeadMetadataProblems (#1033)", () => {
  const TITLE = "<title>概要</title>";
  const DESC = '<meta name="description" content="説明"/>';
  const page = (head, body = "") =>
    `<html><head>${head}</head><body>${body}</body></html>`;

  it("各 1 件で空でなければ受理する", () => {
    expect(findHeadMetadataProblems(page(TITLE + DESC))).toEqual([]);
  });

  it("欠落を拒否し、本文の SVG title とコメントと og:description は数えない", () => {
    const head = `<!--${TITLE}${DESC}--><meta property="og:description" content="x"/>`;
    const body = `<svg><title>図</title></svg>${DESC}`;
    expect(findHeadMetadataProblems(page(head, body))).toEqual([
      "title が 0 個です",
      "meta description が 0 個です",
    ]);
  });

  it("script 内の文字列は数えない", () => {
    const script = `<script>const s = '${TITLE}${DESC}';</script>`;
    expect(findHeadMetadataProblems(page(TITLE + DESC + script))).toEqual([]);
  });

  it("重複を拒否する", () => {
    expect(findHeadMetadataProblems(page((TITLE + DESC).repeat(2)))).toEqual([
      "title が 2 個です",
      "meta description が 2 個です",
    ]);
  });

  it.each([
    '<title> </title><meta name="description" content="  "/>',
    '<title></title><meta name="description"/>',
  ])("空白のみ・空を拒否する: %s", (head) => {
    expect(findHeadMetadataProblems(page(head))).toEqual([
      "title が空です",
      "meta description が空です",
    ]);
  });

  it("head が無ければ拒否する", () => {
    expect(findHeadMetadataProblems(TITLE + DESC)).toEqual([
      "head 要素がありません",
    ]);
  });
});

describe("findLlmsBodyProblems (#886)", () => {
  const REQUIRED = ["# Timeline DSL", "llms-full.txt"];

  it("必須文字列がそろえば問題なし", () => {
    expect(
      findLlmsBodyProblems("# Timeline DSL\n- llms-full.txt", REQUIRED)
    ).toEqual([]);
  });

  it("空本文・空白のみを拒否する", () => {
    expect(findLlmsBodyProblems("", REQUIRED)).toEqual(["body is empty"]);
    expect(findLlmsBodyProblems(" \n\t", REQUIRED)).toEqual(["body is empty"]);
  });

  it("エラーページ相当の本文を拒否する", () => {
    expect(
      findLlmsBodyProblems("<html><body>Not Found</body></html>", REQUIRED)
    ).toHaveLength(2);
  });

  it.each([
    ["full", LLMS_FULL_REQUIRED],
    ["small", LLMS_SMALL_REQUIRED],
  ])(
    "%s: 英語版 Docs の概要見出しを行として要求する (#1037)",
    (_, required) => {
      const japaneseOnly = `${required[0]}\n\n# 概要\n`;
      expect(findLlmsBodyProblems(japaneseOnly, required)).toHaveLength(1);
      expect(
        findLlmsBodyProblems(`${japaneseOnly}\n## Overview\n`, required)
      ).toHaveLength(1);
      expect(
        findLlmsBodyProblems(`${japaneseOnly}\n# Overview\n`, required)
      ).toEqual([]);
    }
  );
});

describe("findDocsMdProblems (#1041)", () => {
  const page = (body) => async () => new Response(body);
  const valid = "---\ntitle: Overview\n---\n\n本文\n";

  it("日英 40 件が対象で、ルートは /docs.md と /en/docs.md", () => {
    expect(DOCS_MD_PATHS).toHaveLength(40);
    expect(DOCS_MD_PATHS).toContain("/docs.md");
    expect(DOCS_MD_PATHS).toContain("/en/docs.md");
    expect(DOCS_MD_PATHS.filter((p) => p.startsWith("/en/"))).toHaveLength(20);
  });

  it("全件が frontmatter の title を持てば問題なし", async () => {
    expect(await findDocsMdProblems(DOCS_MD_PATHS, page(valid))).toEqual([]);
  });

  it("英語ページの欠落を検出する", async () => {
    const fetchPage = async (path) =>
      path === "/en/docs/faq.md"
        ? new Response("Not Found", { status: 404 })
        : new Response(valid);
    expect(await findDocsMdProblems(DOCS_MD_PATHS, fetchPage)).toEqual([
      "/en/docs/faq.md returned HTTP 404",
    ]);
  });

  it.each([
    ["本文にだけ title: がある", "---\ndescription: x\n---\ntitle: body\n"],
    ["frontmatter が無い", "title: body\n"],
    ["frontmatter が先頭に無い", "text\n---\ntitle: x\n---\n"],
    ["title が空", "---\ntitle:\ndescription: x\n---\n"],
    ["title が空文字列", '---\ntitle: ""\n---\n'],
  ])("%s本文を拒否する", async (_label, body) => {
    expect(await findDocsMdProblems(["/docs.md"], page(body))).toEqual([
      "/docs.md has no non-empty frontmatter title",
    ]);
  });
});

describe("findJsonLdProblems (#871)", () => {
  it("配列・@graph 内の @type を含め、required がそろえば問題なし", () => {
    const html =
      ld('{"@type":"Organization"}') +
      ld('{"@graph":[{"@type":["WebPage","Thing"]}]}');
    expect(findJsonLdProblems(html, REQ)).toEqual([]);
  });

  it("script 要素が無ければ拒否する", () => {
    expect(
      findJsonLdProblems('<p>"@type":"Organization" "@type":"WebPage"</p>', REQ)
    ).toHaveLength(1);
  });

  it("JSON 構文が不正なら拒否する", () => {
    const problems = findJsonLdProblems(
      ld('{"@type":"Organization",}') + ld('{"@type":"WebPage"}'),
      REQ
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]).toContain("構文");
  });

  it("HTML コメント内だけの @type は拒否する", () => {
    const html =
      ld('{"@type":"Organization"}') +
      '<!-- <script type="application/ld+json">{"@type":"WebPage"}</script> -->';
    expect(findJsonLdProblems(html, REQ)).toEqual([
      "JSON-LD に @type WebPage がありません",
    ]);
  });

  it("textarea 内の script 文字列は拒否する (#888)", () => {
    const html = `<textarea>${ld('{"@type":"Organization"}')}</textarea>`;
    expect(findJsonLdProblems(html, REQ)).toHaveLength(1);
  });

  it("data-type 属性だけの script は拒否する (#888)", () => {
    const html =
      '<script data-type="application/ld+json">{"@type":"Organization"}</script>';
    expect(findJsonLdProblems(html, REQ)).toHaveLength(1);
  });
});

describe("findOgImageProblems (#877)", () => {
  const IMG = "/og/home.png";
  const og = (content) => `<meta property="og:image" content="${content}">`;

  it("og:image の content が期待パスなら絶対 URL でも相対でも通る", () => {
    expect(findOgImageProblems(og(`https://example.com${IMG}`), IMG)).toEqual({
      problems: [],
      path: IMG,
    });
    expect(findOgImageProblems(og(IMG), IMG).problems).toEqual([]);
  });

  it("属性順が逆でも content を取得する", () => {
    const html = `<meta content="${IMG}" property="og:image" />`;
    expect(findOgImageProblems(html, IMG).problems).toEqual([]);
  });

  it("og:image が誤りで twitter:image だけ正しい場合は拒否する", () => {
    const html = `${og("/wrong.png")}<meta name="twitter:image" content="${IMG}">`;
    expect(findOgImageProblems(html, IMG).problems).toHaveLength(1);
  });

  it("コメント内だけに og:image がある場合は拒否する", () => {
    expect(
      findOgImageProblems(`<!-- ${og(IMG)} -->`, IMG).problems
    ).toHaveLength(1);
  });

  it("script 内の文字列だけに og:image がある場合は拒否する", () => {
    const html = `<script>const example = '${og(IMG)}';</script>`;
    expect(findOgImageProblems(html, IMG).problems).toHaveLength(1);
  });

  it("引用符なしの property / content も取得する", () => {
    const html = `<meta property=og:image content=${IMG}>`;
    expect(findOgImageProblems(html, IMG).problems).toEqual([]);
  });

  it("og:image が無ければ拒否する", () => {
    expect(findOgImageProblems(`<p>${IMG}</p>`, IMG).problems).toHaveLength(1);
  });
});

const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

// 実際にデコードできる PNG（8bit グレースケール・全画素 0）を組み立てる。
const png = (width, height) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  const raw = Buffer.alloc(height * (1 + width));
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ])
  );
};

describe("findPngProblems (#890, #892)", () => {
  it("正常な 1200x630 PNG を受理する", () => {
    expect(findPngProblems(png(1200, 630), 1200, 630)).toEqual([]);
  });

  it("IHDR 途中の 24 バイトで切れた本文を拒否する (#892)", () => {
    const truncated = png(1200, 630).slice(0, 24);
    expect(findPngProblems(truncated, 1200, 630)).toHaveLength(1);
  });

  it("IEND を欠く本文を拒否する (#892)", () => {
    const full = png(1200, 630);
    expect(
      findPngProblems(full.slice(0, full.length - 12), 1200, 630)
    ).toHaveLength(1);
  });

  it("IDAT を欠く本文を拒否する (#892)", () => {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(1200, 0);
    ihdr.writeUInt32BE(630, 4);
    const bytes = new Uint8Array(
      Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk("IHDR", ihdr),
        chunk("IEND", Buffer.alloc(0)),
      ])
    );
    expect(findPngProblems(bytes, 1200, 630)).toHaveLength(1);
  });

  it("CRC が壊れた本文を拒否する (#892)", () => {
    const bytes = png(1200, 630);
    bytes[bytes.length - 1] ^= 0xff;
    expect(findPngProblems(bytes, 1200, 630)).toHaveLength(1);
  });

  describe("画素データの検証 (#894)", () => {
    const withRaw = (raw) => {
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(1200, 0);
      ihdr.writeUInt32BE(630, 4);
      ihdr[8] = 8;
      return new Uint8Array(
        Buffer.concat([
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          chunk("IHDR", ihdr),
          chunk("IDAT", deflateSync(raw)),
          chunk("IEND", Buffer.alloc(0)),
        ])
      );
    };

    it("展開結果が 0 バイトの IDAT を拒否する", () => {
      expect(findPngProblems(withRaw(Buffer.alloc(0)), 1200, 630)).toHaveLength(
        1
      );
    });

    it("走査線が不足する IDAT を拒否する", () => {
      expect(
        findPngProblems(withRaw(Buffer.alloc(629 * 1201)), 1200, 630)
      ).toHaveLength(1);
    });

    it("走査線が余る IDAT を拒否する", () => {
      expect(
        findPngProblems(withRaw(Buffer.alloc(631 * 1201)), 1200, 630)
      ).toHaveLength(1);
    });

    it("不正なフィルター種別を拒否する", () => {
      const raw = Buffer.alloc(630 * 1201);
      raw[10 * 1201] = 5;
      expect(findPngProblems(withRaw(raw), 1200, 630)).toHaveLength(1);
    });

    it("color type と bit depth の組み合わせが不正なら拒否する", () => {
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(1200, 0);
      ihdr.writeUInt32BE(630, 4);
      ihdr[8] = 4; // color type 2 (RGB) は 8/16bit のみ
      ihdr[9] = 2;
      const bytes = new Uint8Array(
        Buffer.concat([
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          chunk("IHDR", ihdr),
          chunk("IDAT", deflateSync(Buffer.alloc(630 * 1801))),
          chunk("IEND", Buffer.alloc(0)),
        ])
      );
      expect(findPngProblems(bytes, 1200, 630)).toHaveLength(1);
    });
  });

  it("空本文を拒否する", () => {
    expect(findPngProblems(new Uint8Array(), 1200, 630)).toHaveLength(1);
  });

  it("PNG 署名でない本文を拒否する", () => {
    const jpeg = new Uint8Array(33).fill(0xff);
    expect(findPngProblems(jpeg, 1200, 630)).toHaveLength(1);
  });

  it("実寸が異なる PNG を拒否する", () => {
    expect(findPngProblems(png(600, 315), 1200, 630)).toHaveLength(1);
  });
});

const EXPECTED = { statusText: "WASM 処理に失敗しました", retryText: "再試行" };

const failed = {
  state: "error",
  statusText: "WASM 処理に失敗しました",
  diagnosticsText: "エラー 1 件 / 警告 0 件 / 情報 0 件 failed to fetch",
  retryButtonText: "再試行",
};

describe("findWasmFailureProblems (#847)", () => {
  it("失敗状態・通知・再試行がそろっていれば問題なし", () => {
    expect(findWasmFailureProblems(failed, EXPECTED)).toEqual([]);
  });

  it("正常な説明文だけの状態では失敗する", () => {
    const problems = findWasmFailureProblems(
      {
        state: "loading",
        statusText: "",
        diagnosticsText: "",
        retryButtonText: "",
      },
      EXPECTED
    );
    expect(problems.length).toBe(4);
  });

  it("loading 表示（WASM を初期化中...）では失敗する", () => {
    const problems = findWasmFailureProblems(
      { ...failed, state: "loading", statusText: "WASM を初期化中..." },
      EXPECTED
    );
    expect(problems.length).toBeGreaterThan(0);
  });

  it("エラー 0 件の診断表示だけでは失敗する", () => {
    const problems = findWasmFailureProblems(
      {
        state: "ready",
        statusText: "診断結果なし",
        diagnosticsText: "エラー 0 件 / 警告 0 件 / 情報 0 件",
        retryButtonText: "",
      },
      EXPECTED
    );
    expect(problems.length).toBeGreaterThan(0);
  });

  it("DSL 診断エラー（WASM 失敗ではない）では失敗する", () => {
    const problems = findWasmFailureProblems(
      { ...failed, statusText: "構文または参照エラーを検出しました" },
      EXPECTED
    );
    expect(problems).toHaveLength(1);
  });

  it("再試行ボタンが無ければ失敗する", () => {
    expect(
      findWasmFailureProblems({ ...failed, retryButtonText: "" }, EXPECTED)
    ).toHaveLength(1);
  });
});
