import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const NodeSchema = new Schema(
  {
    _id: { type: String, required: true },
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true,
    },
    kind: {
      type: String,
      enum: ["card", "sticky", "frame", "image", "link", "drawing"],
      required: true,
      default: "card",
    },
    x: { type: Number, required: true },
    y: { type: Number, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    title: { type: String, default: "" },
    body: { type: String, default: "" },
    color: { type: String, default: null },

    // Image nodes
    src: { type: String, default: null },

    // Link nodes
    url: { type: String, default: null },
    ogTitle: { type: String, default: null },
    ogDescription: { type: String, default: null },
    ogImage: { type: String, default: null },
    ogSite: { type: String, default: null },

    // Drawing nodes
    points: { type: [Number], default: undefined },
    strokeColor: { type: String, default: null },
    strokeWidth: { type: Number, default: null },

    author: {
      type: new Schema({ id: String, name: String }, { _id: false }),
      default: undefined,
    },
  },
  { timestamps: true, _id: false },
);

export type NodeDoc = InferSchemaType<typeof NodeSchema> & {
  createdAt: Date;
  updatedAt: Date;
};

export const NodeModel: Model<NodeDoc> =
  (mongoose.models.Node as Model<NodeDoc>) ||
  mongoose.model<NodeDoc>("Node", NodeSchema);

export function authorOf(n: {
  author?: { id?: string | null; name?: string | null } | null;
}): { id: string; name: string } | undefined {
  return n.author?.id ? { id: n.author.id, name: n.author.name ?? "" } : undefined;
}
