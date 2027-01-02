// @vitest-environment node
// seo-jsonld.ts はブラウザ API に依存しない純粋関数群なので node 環境で検証する。
import { describe, expect, it } from "vitest";
import {
  breadcrumbLd,
  type ChangelogRelease,
  changelogLd,
  faqPageLd,
  graphLd,
  itemListLd,
  organizationLd,
  softwareApplicationLd,
  webPageLd,
} from "./seo-jsonld";

const SITE_URL = new URL("https://tdsl.keroway.com/");

describe("organizationLd", () => {
  it("Organization スキーマの必須フィールドを生成する", () => {
    const ld = organizationLd(SITE_URL);
    expect(ld["@type"]).toBe("Organization");
    expect(ld["@id"]).toBe("#organization");
    expect(ld.name).toBe("Timeline DSL");
    // url は末尾スラッシュを落とす
    expect(ld.url).toBe("https://tdsl.keroway.com");
    expect(ld.logo).toBe("https://tdsl.keroway.com/icon.svg");
    expect(ld.sameAs).toEqual(["https://github.com/keroway/timeline-dsl"]);
  });
});

describe("webPageLd", () => {
  it("ja locale で inLanguage=ja の WebPage を生成する", () => {
    const ld = webPageLd({
      siteUrl: SITE_URL,
      pathname: "/playground/",
      title: "Playground",
      description: "ブラウザで試す",
      locale: "ja",
    });
    expect(ld["@type"]).toBe("WebPage");
    expect(ld.url).toBe("https://tdsl.keroway.com/playground/");
    expect(ld.name).toBe("Playground");
    expect(ld.description).toBe("ブラウザで試す");
    expect(ld.inLanguage).toBe("ja");
    expect(ld.isPartOf).toEqual({ "@id": "#organization" });
  });

  it("en locale で inLanguage=en の WebPage を生成する", () => {
    const ld = webPageLd({
      siteUrl: SITE_URL,
      pathname: "/en/playground/",
      title: "Playground",
      description: "Try in the browser",
      locale: "en",
    });
    expect(ld.inLanguage).toBe("en");
    expect(ld.url).toBe("https://tdsl.keroway.com/en/playground/");
  });
});

describe("softwareApplicationLd", () => {
  it("ja / en で description が切り替わり共通フィールドを保持する", () => {
    const ja = softwareApplicationLd(SITE_URL, "ja");
    const en = softwareApplicationLd(SITE_URL, "en");
    expect(ja["@type"]).toBe("SoftwareApplication");
    expect(ja.applicationCategory).toBe("DeveloperApplication");
    expect(ja.url).toBe("https://tdsl.keroway.com");
    expect(ja.offers).toEqual({
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    });
    expect(ja.publisher).toEqual({ "@id": "#organization" });
    // locale 別 description は別物
    expect(ja.description).not.toBe(en.description);
    expect(String(en.description)).toMatch(/DSL/);
  });
});

describe("breadcrumbLd", () => {
  it("position が 1 始まりで item が絶対 URL 化される", () => {
    const ld = breadcrumbLd(
      [
        { name: "Home", url: "/" },
        { name: "Docs", url: "/docs/" },
      ],
      SITE_URL
    );
    expect(ld["@type"]).toBe("BreadcrumbList");
    const items = ld.itemListElement as Array<Record<string, unknown>>;
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      "@type": "ListItem",
      position: 1,
      name: "Home",
      item: "https://tdsl.keroway.com/",
    });
    expect(items[1]).toMatchObject({
      position: 2,
      item: "https://tdsl.keroway.com/docs/",
    });
  });
});

describe("changelogLd", () => {
  const releases: ChangelogRelease[] = [
    {
      name: "v1.14.0",
      tagName: "v1.14.0",
      publishedAt: "2026-05-01T00:00:00Z",
      url: "https://github.com/keroway/timeline-dsl/releases/tag/v1.14.0",
      body: "## Features\n\n- `tdsl fmt` added\n\n```sh\ntdsl fmt\n```",
    },
  ];

  it("CollectionPage と Article の必須フィールドを locale 別に生成する", () => {
    const ld = changelogLd({
      siteUrl: SITE_URL,
      pathname: "/en/changelog/",
      locale: "en",
      releases,
    });
    expect(ld["@type"]).toBe("CollectionPage");
    expect(ld.url).toBe("https://tdsl.keroway.com/en/changelog/");
    expect(ld.mainEntityOfPage).toBe(ld.url);
    expect(ld.inLanguage).toBe("en");
    const parts = ld.hasPart as Array<Record<string, unknown>>;
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({
      "@type": "Article",
      name: "v1.14.0",
      datePublished: "2026-05-01T00:00:00Z",
      url: "https://github.com/keroway/timeline-dsl/releases/tag/v1.14.0",
      inLanguage: "en",
    });
    // description は markdown 記号とコードブロックを落としたプレーンテキスト
    // （インラインコードは囲みだけ外す）
    expect(String(parts[0].description)).not.toMatch(/[`#]/);
    expect(String(parts[0].description)).toBe("Features tdsl fmt added");
  });

  it("v3.0.0 の移行手順に含まれるインラインコードの中身を残す", () => {
    const ld = changelogLd({
      siteUrl: SITE_URL,
      pathname: "/changelog/",
      locale: "ja",
      releases: [
        {
          ...releases[0],
          body: [
            "## v3.0.0 — compatibility and migration",
            "",
            "This major release includes changes that require migration:",
            "",
            "- CSV tags use `|` separators and reversible escaping; commas are retained inside tags. Update CSV producers and consumers together.",
            "- Rust callers constructing `SourceSpan` literals must add `end_line` (for example, `None`). JSON IR keeps the field optional.",
          ].join("\r\n"),
        },
      ],
    });
    const parts = ld.hasPart as Array<Record<string, unknown>>;
    expect(parts[0].description).toContain("CSV tags use | separators");
    expect(parts[0].description).toContain(
      "constructing SourceSpan literals must add end_line"
    );
  });

  it("本文中のハイフンと下線を保ち、Markdown 構文の記号だけを落とす", () => {
    const ld = changelogLd({
      siteUrl: SITE_URL,
      pathname: "/changelog/",
      locale: "ja",
      releases: [
        {
          ...releases[0],
          body: [
            "## What's Changed",
            "* check TAP_BUMP_TOKEN in https://github.com/keroway/timeline-dsl/pull/1029",
            "- __bold__ and _em_ (_note_)",
            "> - quoted item",
            "",
            "---",
            "___",
            "| a | b |",
            "|---|:-:|",
          ].join("\r\n"),
        },
      ],
    });
    const parts = ld.hasPart as Array<Record<string, unknown>>;
    expect(parts[0].description).toBe(
      "What's Changed check TAP_BUMP_TOKEN in https://github.com/keroway/timeline-dsl/pull/1029 bold and em note quoted item a b"
    );
  });

  it.each([
    ["> ---", undefined],
    ["> ___", undefined],
    ["* - item", "item"],
    ["- - item", "item"],
    ["_outer __inner__ outer_", "outer inner outer"],
    ["Fix:_em_", "Fix:em"],
    ["_first\nsecond_", "first second"],
    ["_first\r\n\r\nsecond_", "_first second_"],
    ["keep _unused and snake_case_name", "keep _unused and snake_case_name"],
    ["`__init__` and `a[0] > *p`", "__init__ and a[0] > *p"],
    ["`` a ` b ``", "a ` b"],
    ["> use `a\n> b`", "use a b"],
    ["lone ` tick\n\nnext `x`", "lone tick next x"],
    ["literal \uE0000\uE000 then `x`", "literal \uE0000\uE000 then x"],
  ])("Markdown の本文 %j を %j にする", (body, expected) => {
    const ld = changelogLd({
      siteUrl: SITE_URL,
      pathname: "/changelog/",
      locale: "ja",
      releases: [{ ...releases[0], body }],
    });
    const parts = ld.hasPart as Array<Record<string, unknown>>;
    expect(parts[0].description).toBe(expected);
  });

  it("name 未指定なら tagName を、body 空なら description を省く", () => {
    const ld = changelogLd({
      siteUrl: SITE_URL,
      pathname: "/changelog/",
      locale: "ja",
      releases: [
        {
          name: "",
          tagName: "v1.0.0",
          publishedAt: "2026-01-01T00:00:00Z",
          url: "https://example.com/tag",
          body: "",
        },
      ],
    });
    const parts = ld.hasPart as Array<Record<string, unknown>>;
    expect(parts[0].name).toBe("v1.0.0");
    expect(parts[0]).not.toHaveProperty("description");
    expect(parts[0].inLanguage).toBe("ja");
  });
});

describe("itemListLd", () => {
  it("ItemList / ListItem を position 連番付きで生成する", () => {
    const ld = itemListLd({
      siteUrl: SITE_URL,
      pathname: "/gallery/",
      locale: "ja",
      name: "Gallery",
      description: "サンプル集",
      items: [
        { name: "日本近現代史", description: "幕末から大正までの年表" },
        { name: "開発ロードマップ" },
      ],
    });
    expect(ld["@type"]).toBe("ItemList");
    expect(ld.url).toBe("https://tdsl.keroway.com/gallery/");
    expect(ld.mainEntityOfPage).toBe(ld.url);
    expect(ld.inLanguage).toBe("ja");
    expect(ld.isPartOf).toEqual({ "@id": "#organization" });
    const elements = ld.itemListElement as Array<Record<string, unknown>>;
    expect(elements).toHaveLength(2);
    expect(elements[0]).toEqual({
      "@type": "ListItem",
      position: 1,
      name: "日本近現代史",
      description: "幕末から大正までの年表",
    });
    // description 省略時はキー自体を出さない
    expect(elements[1]).toEqual({
      "@type": "ListItem",
      position: 2,
      name: "開発ロードマップ",
    });
  });

  it("en locale で inLanguage=en の URL に揃える", () => {
    const ld = itemListLd({
      siteUrl: SITE_URL,
      pathname: "/en/playground/",
      locale: "en",
      name: "Playground",
      description: "Try in the browser",
      items: [{ name: "Minimal" }],
    });
    expect(ld.inLanguage).toBe("en");
    expect(ld.url).toBe("https://tdsl.keroway.com/en/playground/");
    expect(ld.mainEntityOfPage).toBe("https://tdsl.keroway.com/en/playground/");
  });
});

describe("faqPageLd", () => {
  it("FAQPage / Question / Answer の入れ子構造を生成する", () => {
    const ld = faqPageLd({
      siteUrl: SITE_URL,
      pathname: "/docs/faq/",
      locale: "ja",
      faqs: [{ question: "Q1?", answer: "A1." }],
    });
    expect(ld["@type"]).toBe("FAQPage");
    expect(ld.url).toBe("https://tdsl.keroway.com/docs/faq/");
    expect(ld.mainEntityOfPage).toBe(ld.url);
    expect(ld.inLanguage).toBe("ja");
    const entities = ld.mainEntity as Array<Record<string, unknown>>;
    expect(entities[0]).toMatchObject({
      "@type": "Question",
      name: "Q1?",
      acceptedAnswer: { "@type": "Answer", text: "A1." },
    });
  });
});

describe("graphLd", () => {
  it("@context と @graph を持つ JSON 文字列を返す", () => {
    const json = graphLd([organizationLd(SITE_URL)]);
    const parsed = JSON.parse(json);
    expect(parsed["@context"]).toBe("https://schema.org");
    expect(Array.isArray(parsed["@graph"])).toBe(true);
    expect(parsed["@graph"][0]["@type"]).toBe("Organization");
  });

  it("`</script>` を含む値でも script 終了構文を出力せず JSON.parse で復元できる", () => {
    const name = "</script><p>probe</p>";
    const json = graphLd([{ "@type": "Article", name }]);
    expect(json).not.toContain("<");
    expect(JSON.parse(json)["@graph"][0].name).toBe(name);
  });
});
