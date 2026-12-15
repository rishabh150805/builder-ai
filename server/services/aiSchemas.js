
import { z } from "zod";

// ---------------- GENERATION RESULT ----------------

export const GenerationResultSchema = z.object({
    files: z.record(z.string(), z.string()),
    description: z.string(),
}).strict();


// ---------------- FILE OPERATIONS ----------------

export const FileOpSchema = z.object({
    op: z.enum(["create", "update", "delete"]),
    path: z.string(),

    // All fields are required, but can contain null
    content: z.string().nullable(),
    search: z.string().nullable(),
    replace: z.string().nullable(),

}).strict();


// ---------------- REVISION RESULT ----------------

export const RevisionResultSchema = z.object({
    operations: z.array(FileOpSchema),
    description: z.string(),
}).strict();


// ---------------- PROJECT FILE PLAN ----------------

export const FilePlanSchema = z.object({

    files: z.array(
        z.object({
            path: z.string(),
            description: z.string(),

            // Required fields
            exports: z.string(),
            imports: z.array(z.string()),

        }).strict()
    ),

    // Required fields
    projectName: z.string(),
    projectDescription: z.string(),

}).strict();


// ---------------- FILE CODE ----------------

export const FileCodeSchema = z.object({
    code: z.string(),
}).strict();
