/** @type {import('eslint').Rule.RuleModule} */
module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require page files to declare a rendering strategy, and require force-dynamic when using env().",
    },
    messages: {
      missingStrategy:
        'page.tsx must export "dynamic" or "revalidate" to declare its rendering strategy. ' +
        'Use `export const dynamic = "force-dynamic"` or `export const revalidate = false`.',
      envRequiresForceDynamic:
        "Pages that use env() must export `dynamic = 'force-dynamic'`. " +
        "revalidate alone does not prevent build-time rendering, which fails without env vars in Docker.",
    },
  },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    if (!filename.endsWith("/page.tsx") && !filename.endsWith("/page.ts")) {
      return {};
    }

    let hasForceDynamic = false;
    let hasAnyStrategy = false;
    let importsEnv = false;

    return {
      ImportDeclaration(node) {
        if (node.source.value === "@/env") {
          importsEnv = true;
        }
      },
      ExportNamedDeclaration(node) {
        const decl = node.declaration;
        if (!decl || decl.type !== "VariableDeclaration") return;
        for (const declarator of decl.declarations) {
          if (
            declarator.id.name === "dynamic" ||
            declarator.id.name === "revalidate"
          ) {
            hasAnyStrategy = true;
          }
          if (
            declarator.id.name === "dynamic" &&
            declarator.init?.value === "force-dynamic"
          ) {
            hasForceDynamic = true;
          }
        }
      },
      "Program:exit"(node) {
        if (!hasAnyStrategy) {
          context.report({ node, messageId: "missingStrategy" });
        } else if (importsEnv && !hasForceDynamic) {
          context.report({ node, messageId: "envRequiresForceDynamic" });
        }
      },
    };
  },
};
