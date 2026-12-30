// changelog は複数のリリース本文を 1 ページに並べるため、本文ごとの描画では
// 見出し id がページ内で重複し、見出しレベルもリリース名 (h3) より上になる。
// id に tagName を接頭辞として付け、本文の最上位の見出しを h4 にそろえる。
// id の採番後 (rehypeHeadingIds の後) に適用すること。
type HastNode = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

type VFileLike = {
  data: { astro?: { frontmatter?: Record<string, unknown> } };
};

const TOP_BODY_LEVEL = 4;

function collectElements(node: HastNode, found: HastNode[] = []): HastNode[] {
  for (const child of node.children ?? []) {
    if (child.type === "element") found.push(child);
    collectElements(child, found);
  }
  return found;
}

function headingLevel(node: HastNode): number | undefined {
  const match = /^h([1-6])$/.exec(node.tagName ?? "");
  return match ? Number(match[1]) : undefined;
}

// Markdown の `[x](#日本語)` は percent-encoding された href になる。
function decodeFragment(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

export function rehypeReleaseNotes() {
  return (tree: HastNode, file: VFileLike) => {
    const tagName = file.data.astro?.frontmatter?.tagName;
    if (typeof tagName !== "string" || !tagName) {
      throw new Error("rehypeReleaseNotes: frontmatter.tagName is required");
    }

    const elements = collectElements(tree);
    const levels = elements
      .map(headingLevel)
      .filter((level) => level !== undefined);
    const shift = TOP_BODY_LEVEL - Math.min(...levels);
    const renamedIds = new Map<string, string>();

    for (const element of elements) {
      const level = headingLevel(element);
      if (level !== undefined)
        element.tagName = `h${Math.min(level + shift, 6)}`;

      const id = element.properties?.id;
      if (element.properties && typeof id === "string") {
        element.properties.id = `${tagName}-${id}`;
        renamedIds.set(`#${id}`, `#${tagName}-${id}`);
      }
    }

    for (const element of elements) {
      const href = element.properties?.href;
      if (element.properties && typeof href === "string") {
        element.properties.href = renamedIds.get(decodeFragment(href)) ?? href;
      }

      const describedBy = element.properties?.ariaDescribedBy;
      if (element.properties && Array.isArray(describedBy)) {
        element.properties.ariaDescribedBy = describedBy.map(
          (id) => renamedIds.get(`#${id}`)?.slice(1) ?? id
        );
      }
    }
  };
}
