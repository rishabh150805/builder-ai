
import mongoose from "mongoose";

let isConnected = false;

export async function connectToDatabase() {
    if (isConnected && mongoose.connection.readyState === 1) {
        return;
    }

    if (!process.env.MONGODB_URI) {
        throw new Error("MONGODB_URI is missing");
    }

    try {
        await mongoose.connect(process.env.MONGODB_URI);

        isConnected = mongoose.connection.readyState === 1;

        console.log("Successfully connected to MongoDB.");
    } catch (error) {
        isConnected = false;
        console.error("MongoDB connection error:", error.message);
        throw error;
    }
}
