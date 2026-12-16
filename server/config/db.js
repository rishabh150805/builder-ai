import dns from "node:dns";
import mongoose from "mongoose";

if (!process.env.VERCEL) {
    dns.setServers(["1.1.1.1", "8.8.8.8"]);
}

let cached = global.mongoose;
if (!cached) {
    cached = global.mongoose = { conn: null, promise: null };
}

export async function connectToDatabase() {
    if (cached.conn && mongoose.connection.readyState === 1) {
        return cached.conn;
    }

    if (!process.env.MONGODB_URI) {
        throw new Error("MONGODB_URI is missing");
    }

    if (!cached.promise) {
        cached.promise = mongoose.connect(process.env.MONGODB_URI, {
            serverSelectionTimeoutMS: 5000,
            bufferCommands: false,
        });
    }

    try {
        cached.conn = await cached.promise;
        console.log("Successfully connected to MongoDB.");
        return cached.conn;
    } catch (error) {
        cached.promise = null;
        console.error("MongoDB connection error:", error.message);
        throw error;
    }
}