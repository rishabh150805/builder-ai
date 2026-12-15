
import { createOpenAI } from "@ai-sdk/openai";
import { generateObject } from "ai";
import pMap from "p-map";

import {
    FileCodeSchema,
    FilePlanSchema,
    RevisionResultSchema,
} from "./aiSchemas.js";

import {
    buildFileCodeSystem,
    FILE_PLAN_SYSTEM,
    REVISE_SYSTEM,
} from "./prompts.js";

import { normalizeContent } from "./contentNormalizer.js";

import {
    validateAndFixCode,
    validateRevisionContent,
} from "./codeValidator.js";

// ---------------- CONFIGURATION ----------------

const MODEL = process.env.OPENROUTER_MODEL || "openrouter/free";

const MAX_CONCURRENCY = Math.max(
    1,
    Number.parseInt(process.env.AI_MAX_CONCURRENCY || "4", 10) || 4
);

const MAX_RETRY_ROUNDS = 2;

const openrouter = createOpenAI({
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: process.env.OPENROUTER_API_KEY,
});

const model = openrouter(MODEL);

// ---------------- HELPER FUNCTIONS ----------------

// Normalize file paths
function normalizePath(path) {
    const cleanPath = String(path || "")
        .replace(/\\/g, "/")
        .replace(/^\/+/, "")
        .trim();

    if (!cleanPath) {
        throw new Error("Invalid file path received from AI");
    }

    return "/" + cleanPath;
}

// Create fallback content when generation fails
function createFallback(file) {
    const path = normalizePath(file.path);

    if (path.endsWith(".css")) {
        return `/* Generation failed for ${path}. Please retry. */`;
    }

    if (path.endsWith(".json")) {
        return "{}";
    }

    if (path.endsWith(".html")) {
        return `<!DOCTYPE html>
<html>
<head>
    <title>Generation Failed</title>
</head>
<body>
    <h1>File generation failed</h1>
</body>
</html>`;
    }

    return `import React from "react";

// AI generation failed for this file.
// Original purpose: ${file.description || "Unknown"}

export default function Placeholder() {
    return (
        <div className="p-8 text-center">
            <h2>Generation Failed</h2>
            <p>Please retry generating this component.</p>
        </div>
    );
}`;
}

// Ensure mandatory project files exist
function ensureRequiredFiles(files) {
    if (!files.some((f) => normalizePath(f.path) === "/App.js")) {
        files.unshift({
            path: "/App.js",
            description: "Main React application entry point",
            exports: "default App",
            imports: [],
        });
    }

    if (!files.some((f) => normalizePath(f.path) === "/styles.css")) {
        files.push({
            path: "/styles.css",
            description: "Global CSS styles and animations",
            exports: "none",
            imports: [],
        });
    }

    return files;
}

// ---------------- SINGLE FILE GENERATION ----------------

async function generateSingleFile(
    file,
    allFiles,
    prompt,
    alreadyGeneratedFiles
) {
    const system = buildFileCodeSystem(
        allFiles,
        alreadyGeneratedFiles
    );

    const userMsg = `
Project: ${prompt}

File: ${file.path}
Purpose: ${file.description}

Generate complete, production-quality code.
Include all necessary imports and exports.
Do not return explanations or markdown code fences.
`;

    console.log(`[AI] Generating: ${file.path}`);

    const { object } = await generateObject({
        model,
        schema: FileCodeSchema,
        system,
        prompt: userMsg,
        maxRetries: 2,
    });

    if (!object || typeof object.code !== "string") {
        throw new Error(`Invalid AI response for ${file.path}`);
    }

    let code = normalizeContent(object.code);

    if (!code.trim()) {
        throw new Error(`Empty code generated for ${file.path}`);
    }

    const validation = validateAndFixCode(code, file.path, {
        allPlannedFiles: allFiles,
    });

    code = validation.code;

    if (validation.warnings?.length) {
        console.warn(
            `[Validator] ${file.path}:`,
            validation.warnings
        );
    }

    console.log(
        `[AI] Successfully generated ${file.path} (${code.length} chars)`
    );

    return {
        path: normalizePath(file.path),
        code,
    };
}

// ---------------- PROJECT GENERATION ----------------

export async function generateProject(prompt, callbacks = {}) {
    if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
        throw new Error("Project prompt cannot be empty");
    }

    console.log("[AI] Starting project generation...");

    // PHASE 1: CREATE PROJECT PLAN

    console.log("[AI] Phase 1: Planning project structure");

    const { object: rawPlan } = await generateObject({
        model,
        schema: FilePlanSchema,
        system: FILE_PLAN_SYSTEM,
        prompt: `Plan a complete React website for: ${prompt}`,
        maxRetries: 2,
    });

    if (!rawPlan || !Array.isArray(rawPlan.files)) {
        throw new Error("AI returned an invalid project plan");
    }

    const plan = {
        ...rawPlan,
        projectName: rawPlan.projectName || "Generated Project",
        projectDescription:
            rawPlan.projectDescription || "A React project",
        files: rawPlan.files.map((file) => ({
            ...file,
            path: normalizePath(file.path),
            description: file.description || "Project component",
            exports: file.exports || "",
            imports: Array.isArray(file.imports) ? file.imports : [],
        })),
    };

    if (plan.files.length === 0) {
        throw new Error("AI generated an empty project plan");
    }

    // Remove duplicate file paths
    const uniqueFiles = new Map();

    for (const file of plan.files) {
        uniqueFiles.set(file.path, file);
    }

    plan.files = ensureRequiredFiles([...uniqueFiles.values()]);

    console.log(`[AI] Project: ${plan.projectName}`);
    console.log(`[AI] Planned files: ${plan.files.length}`);

    if (callbacks.onPlan) {
        await callbacks.onPlan(plan);
    }

    // PHASE 2: GENERATE PROJECT FILES

    const files = {};

    let pendingFiles = [...plan.files];

    for (let round = 0; round <= MAX_RETRY_ROUNDS; round++) {
        if (pendingFiles.length === 0) break;

        console.log(
            `[AI] Generation round ${round + 1}: ${pendingFiles.length} files`
        );

        const results = await pMap(
            pendingFiles,
            async (file) => {
                try {
                    if (callbacks.onFileStart) {
                        await callbacks.onFileStart(file.path);
                    }

                    const result = await generateSingleFile(
                        file,
                        plan.files,
                        prompt,
                        files
                    );

                    if (callbacks.onFileComplete) {
                        await callbacks.onFileComplete(
                            result.path,
                            result.code
                        );
                    }

                    return {
                        success: true,
                        result,
                        file,
                    };
                } catch (error) {
                    console.error(
                        `[AI] Failed: ${file.path}`,
                        error.message
                    );

                    return {
                        success: false,
                        file,
                        error,
                    };
                }
            },
            {
                concurrency: MAX_CONCURRENCY,
            }
        );

        const failedFiles = [];

        for (const entry of results) {
            if (entry.success) {
                files[entry.result.path] = entry.result.code;
            } else {
                failedFiles.push(entry.file);
            }
        }

        pendingFiles = failedFiles;

        if (pendingFiles.length > 0 && round < MAX_RETRY_ROUNDS) {
            console.log(
                `[AI] Retrying ${pendingFiles.length} failed files`
            );
        }
    }

    // PHASE 3: FALLBACK FOR FAILED FILES

    if (pendingFiles.length > 0) {
        console.warn(
            `[AI] Using fallback for ${pendingFiles.length} files`
        );

        for (const file of pendingFiles) {
            const path = normalizePath(file.path);

            files[path] = createFallback(file);

            if (callbacks.onFileComplete) {
                await callbacks.onFileComplete(path, files[path]);
            }
        }
    }

    // PHASE 4: FINAL VALIDATION

    if (!files["/App.js"]) {
        throw new Error("Failed to create the main App.js file");
    }

    if (!files["/styles.css"]) {
        files["/styles.css"] = "/* Global styles */";
    }

    console.log(
        `[AI] Project generation completed: ${Object.keys(files).length} files`
    );

    return {
        files,
        description: plan.projectDescription,
    };
}

// ---------------- PROJECT REVISION ----------------

export async function reviseProject(
    prompt,
    manifest = [],
    relevantFiles = {},
    recentMessages = []
) {
    if (!prompt || !prompt.trim()) {
        throw new Error("Revision prompt cannot be empty");
    }

    const contextParts = [];

    contextParts.push("## Current Project Files");

    for (const file of manifest) {
        contextParts.push(
            `${file.path} (${file.hash}, ${file.size}B)`
        );
    }

    if (Object.keys(relevantFiles).length > 0) {
        contextParts.push("\n## File Contents");

        for (const [path, content] of Object.entries(relevantFiles)) {
            contextParts.push(
                `\n### ${path}\n\`\`\`\n${content}\n\`\`\``
            );
        }
    }

    if (recentMessages.length > 0) {
        contextParts.push("\n## Recent Conversation");

        for (const msg of recentMessages.slice(-3)) {
            contextParts.push(`${msg.role}: ${msg.content}`);
        }
    }

    contextParts.push(`\n## Revision Request\n${prompt}`);

    console.log("[AI] Revising project...");

    const { object: rawParsed } = await generateObject({
        model,
        schema: RevisionResultSchema,
        system: REVISE_SYSTEM,
        prompt: contextParts.join("\n"),
        maxRetries: 2,
    });

    if (!Array.isArray(rawParsed.operations)) {
        throw new Error("Invalid revision response from AI");
    }

    const operations = rawParsed.operations.map((operation) => {
        const op = { ...operation };

        const operationType = String(op.op || "")
            .trim()
            .toLowerCase();

        const operationMap = {
            add: "create",
            new: "create",
            edit: "update",
            modify: "update",
            patch: "update",
            remove: "delete",
            del: "delete",
            rm: "delete",
        };

        op.op = operationMap[operationType] || operationType;

        op.path = normalizePath(op.path);

        if (typeof op.content === "string") {
            op.content = normalizeContent(op.content);
        }

        if (typeof op.search === "string") {
            op.search = normalizeContent(op.search);
        }

        if (typeof op.replace === "string") {
            op.replace = normalizeContent(op.replace);
        }

        if (op.op === "create" && typeof op.content === "string") {
            const validation = validateRevisionContent(
                op.content,
                op.path,
                "create"
            );

            op.content = validation.content;
        }

        if (op.op === "update" && typeof op.replace === "string") {
            const validation = validateRevisionContent(
                op.replace,
                op.path,
                "update"
            );

            op.replace = validation.content;
        }

        return op;
    });

    return {
        ...rawParsed,
        operations,
    };
}
