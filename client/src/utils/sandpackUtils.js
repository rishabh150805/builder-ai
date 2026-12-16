const SCRIPT_EXT_REGEX = new RegExp("\\.(jsx?|tsx?)$", "i");
const CSS_EXT_REGEX = new RegExp("\\.css$", "i");
const FILE_EXT_REGEX = new RegExp("\\.[^/.]+$");
const FENCE_REGEX = new RegExp("^\\s*```[a-zA-Z]*\\s*\r?\n?", "gm");
const IGNORED_PACKAGES = new Set(["react", "react-dom"]);
const EXTERNAL_PROTOCOL_REGEX = /^(https?:|data:|blob:|node:)/i;
const DOLLAR_BRACE = String.fromCharCode(36) + "{";
const ARROW_PARAMS_BROKEN_REGEX = /(\([^()]*\)\s*)=\s*\/>/g;
const IDENT_ARROW_BROKEN_REGEX = new RegExp(
    "(\\{\\s*(?:async\\s+)?[a-zA-Z_" +
        String.fromCharCode(36) +
        "][\\w" +
        String.fromCharCode(36) +
        "]*\\s*)=\\s*/>",
    "g"
);

function extractFileCode(file) {
    if (typeof file === "string") return file;
    return file?.content ?? file?.code ?? "";
}

function splitCssDeclarations(cssText) {
    const declarations = [];
    let current = "";
    let parenDepth = 0;
    let activeQuote = null;

    for (let i = 0; i < cssText.length; i++) {
        const ch = cssText[i];
        const prev = cssText[i - 1];

        if (activeQuote) {
            current += ch;
            if (ch === activeQuote && prev !== "\\") {
                activeQuote = null;
            }
            continue;
        }

        if (ch === '"' || ch === "'") {
            activeQuote = ch;
            current += ch;
        } else if (ch === "(") {
            parenDepth++;
            current += ch;
        } else if (ch === ")") {
            parenDepth = Math.max(0, parenDepth - 1);
            current += ch;
        } else if (ch === ";" && parenDepth === 0) {
            if (current.trim()) declarations.push(current.trim());
            current = "";
        } else {
            current += ch;
        }
    }

    if (current.trim()) declarations.push(current.trim());
    return declarations;
}

function cssStringToJsxObject(cssText) {
    const entries = splitCssDeclarations(cssText)
        .map((rule) => {
            const colonIndex = rule.indexOf(":");
            if (colonIndex === -1) return null;

            const rawProp = rule.slice(0, colonIndex).trim();
            const rawVal = rule.slice(colonIndex + 1).trim();
            if (!rawProp) return null;

            let jsxProp;
            if (rawProp.startsWith("--")) {
                jsxProp = JSON.stringify(rawProp);
            } else if (rawProp.startsWith("-ms-")) {
                jsxProp = rawProp
                    .slice(1)
                    .replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
            } else {
                jsxProp = rawProp.replace(/-([a-z])/g, (_, letter) =>
                    letter.toUpperCase()
                );
            }

            return jsxProp + ": " + JSON.stringify(rawVal);
        })
        .filter(Boolean);

    return entries.length > 0 ? "style={{ " + entries.join(", ") + " }}" : "style={{}}";
}

export function normalizeJsxStyles(code) {
    if (typeof code !== "string") return code;

    return code
        .replace(/\bstyle\s*=\s*"((?:[^"\\]|\\.)*)"/gs, (_match, cssText) =>
            cssStringToJsxObject(cssText.replace(/\\"/g, '"'))
        )
        .replace(/\bstyle\s*=\s*'((?:[^'\\]|\\.)*)'/gs, (_match, cssText) =>
            cssStringToJsxObject(cssText.replace(/\\'/g, "'"))
        )
        .replace(/\bstyle\s*=\s*\{\s*`([^`]*)`\s*\}/gs, (match, cssText) =>
            cssText.includes(DOLLAR_BRACE) ? match : cssStringToJsxObject(cssText)
        );
}

export function normalizeJsxAttributeQuotes(code) {
    if (typeof code !== "string") return code;

    return code.replace(
        /(\s[a-zA-Z_:][\w:.-]*\s*=\s*)"((?:[^"\\]|\\.)*\\"(?:[^"\\]|\\.)*)"/g,
        (_match, attrPrefix, innerValue) => {
            const safeJsString = innerValue.replace(/\r?\n/g, "\\n");
            return attrPrefix + '{"' + safeJsString + '"}';
        }
    );
}

export function normalizeBrokenArrowFunctions(code) {
    if (typeof code !== "string") return code;

    return code
        .replace(ARROW_PARAMS_BROKEN_REGEX, (_match, params) => params + "=>")
        .replace(IDENT_ARROW_BROKEN_REGEX, (_match, prefix) => prefix + "=>");
}

export function normalizeCss(css) {
    if (typeof css !== "string") return css;

    let cleaned = css.replace(FENCE_REGEX, "");

    const lastCommentOpen = cleaned.lastIndexOf("/*");
    const lastCommentClose = cleaned.lastIndexOf("*/");
    if (lastCommentOpen !== -1 && lastCommentOpen > lastCommentClose) {
        cleaned += "\n*/";
    }

    let prev;
    do {
        prev = cleaned;
        cleaned = cleaned.replace(
            /^([ \t]*(?:--[\w-]+|[a-z-]+)\s*:\s*[^;{}\n]+?)([ \t]*\r?\n[ \t]*(?:--[\w-]+|[a-z-]+)\s*:\s*[^;{}\n]+;)/gm,
            (_match, firstLine, nextLine) => firstLine + ";" + nextLine
        );
    } while (cleaned !== prev);

    const openBraces = (cleaned.match(/\{/g) || []).length;
    const closeBraces = (cleaned.match(/\}/g) || []).length;
    if (openBraces > closeBraces) {
        cleaned += "\n" + "}".repeat(openBraces - closeBraces);
    }

    return cleaned;
}

export function normalizeProjectFile(path, rawCode) {
    if (typeof rawCode !== "string") return "";
    if (SCRIPT_EXT_REGEX.test(path)) {
        return normalizeBrokenArrowFunctions(
            normalizeJsxAttributeQuotes(normalizeJsxStyles(rawCode))
        );
    }
    if (CSS_EXT_REGEX.test(path)) return normalizeCss(rawCode);
    return rawCode;
}

export function buildSandpackFiles(files, activeFile = null) {
    if (!files || typeof files !== "object") return {};

    const spFiles = {};
    for (const [path, content] of Object.entries(files)) {
        const normalizedCode = normalizeProjectFile(path, extractFileCode(content));
        spFiles[path] =
            activeFile !== null
                ? { code: normalizedCode, active: path === activeFile }
                : { code: normalizedCode };
    }
    return spFiles;
}

export function detectDependencies(files) {
    const deps = {};
    if (!files || typeof files !== "object") return deps;

    const allCode = Object.values(files).map(extractFileCode).join("\n");
    const normalizedPaths = Object.keys(files).map((p) =>
        p.startsWith("/") ? p : "/" + p
    );

    const isLocalFileOrFolder = (pkgName) => {
        if (pkgName.startsWith("@/") || pkgName === "@") return true;
        const cleanName = pkgName.replace(/^@\//, "");
        return normalizedPaths.some(
            (p) =>
                p === "/" + cleanName ||
                p.startsWith("/" + cleanName + "/") ||
                p.replace(FILE_EXT_REGEX, "") === "/" + cleanName
        );
    };

    const importRegex = /(?:from|import)\s+['"]([^./'"\s][^'"]*)['"]/g;
    let match;
    while ((match = importRegex.exec(allCode)) !== null) {
        const rawImport = match[1];
        if (EXTERNAL_PROTOCOL_REGEX.test(rawImport)) continue;

        const pkg =
            rawImport.startsWith("@") && !rawImport.startsWith("@/")
                ? rawImport.split("/").slice(0, 2).join("/")
                : rawImport.split("/")[0];

        if (pkg && !IGNORED_PACKAGES.has(pkg) && !isLocalFileOrFolder(pkg)) {
            deps[pkg] = "latest";
        }
    }

    return deps;
}