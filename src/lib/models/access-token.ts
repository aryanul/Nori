import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const AccessTokenSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true, index: true },
  /** Kept with the token, since the account lives in the auth database. */
  userName: { type: String, required: true },
  name: { type: String, required: true },
  /** SHA-256 of the token. The token itself is shown once and never stored. */
  tokenHash: { type: String, required: true, unique: true },
  /** First characters, so people can tell their tokens apart. */
  prefix: { type: String, required: true },
  createdAt: { type: Date, required: true },
  lastUsedAt: { type: Date, default: null },
  expiresAt: { type: Date, default: null },
});

export type AccessTokenDoc = InferSchemaType<typeof AccessTokenSchema> & {
  _id: mongoose.Types.ObjectId;
};

export const AccessToken: Model<AccessTokenDoc> =
  (mongoose.models.AccessToken as Model<AccessTokenDoc>) ||
  mongoose.model<AccessTokenDoc>("AccessToken", AccessTokenSchema);
