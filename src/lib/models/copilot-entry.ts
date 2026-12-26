import mongoose, { Schema, type Model } from "mongoose";
import type { ChatEntry } from "@/lib/copilot/protocol";

export type CopilotEntryDoc = Omit<ChatEntry, "id"> & {
  _id: string;
  workspaceId: mongoose.Types.ObjectId;
};

const CopilotEntrySchema = new Schema<CopilotEntryDoc>(
  {
    _id: { type: String, required: true },
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true,
    },
    authorId: { type: String, required: true },
    authorName: String,
    authorColor: String,
    prompt: String,
    contextCount: Number,
    at: { type: Schema.Types.Mixed, default: null },
    status: String,
    reply: String,
    steps: { type: Schema.Types.Mixed, default: [] },
    touched: { type: [String], default: [] },
    remembered: { type: [String], default: [] },
    memoryError: { type: String, default: null },
    error: { type: String, default: null },
    waiting: { type: Number, default: null },
    undo: String,
    undone: Boolean,
    createdAt: Number,
  },
  { _id: false, versionKey: false },
);

export const CopilotEntryModel: Model<CopilotEntryDoc> =
  (mongoose.models.CopilotEntry as Model<CopilotEntryDoc>) ||
  mongoose.model<CopilotEntryDoc>("CopilotEntry", CopilotEntrySchema);
