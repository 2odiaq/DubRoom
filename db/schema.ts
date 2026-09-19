import {
  sqliteTable,
  text,
  integer,
  real,
  primaryKey,
  index,
} from "drizzle-orm/sqlite-core";
export const profiles = sqliteTable("profiles", {
  id: text().primaryKey(),
  name: text().notNull(),
  created_at: integer().notNull(),
});
export const media = sqliteTable(
  "media",
  {
    id: text().primaryKey(),
    owner_id: text().notNull(),
    session_id: text(),
    kind: text().notNull(),
    contributors: text().notNull().default("[]"),
    mime: text().notNull(),
    bytes: integer().notNull(),
    duration: real().notNull().default(0),
    created_at: integer().notNull(),
  },
  (t) => [index("idx_media_owner").on(t.owner_id)],
);
export const templates = sqliteTable(
  "templates",
  {
    id: text().primaryKey(),
    owner_id: text().notNull(),
    title: text().notNull(),
    visibility: text().notNull().default("private"),
    version: integer().notNull().default(1),
    snapshot: text().notNull(),
    created_at: integer().notNull(),
  },
  (t) => [
    index("idx_templates_owner").on(t.owner_id),
    index("idx_templates_visibility").on(t.visibility),
  ],
);
export const templateVersions = sqliteTable(
  "template_versions",
  {
    template_id: text()
      .notNull()
      .references(() => templates.id),
    version: integer().notNull(),
    snapshot: text().notNull(),
    created_at: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.template_id, t.version] })],
);
export const sessions = sqliteTable("sessions", {
  id: text().primaryKey(),
  host_id: text().notNull(),
  template_id: text().notNull(),
  title: text().notNull(),
  snapshot: text().notNull(),
  phase: text().notNull().default("lobby"),
  mode: text().notNull().default("studio"),
  locked: integer().notNull().default(0),
  invite_hash: text().notNull(),
  assignments: text().notNull().default("{}"),
  revision: integer().notNull().default(0),
  take_revision: integer().notNull().default(0),
  render_id: text(),
  play_at: integer(),
  created_at: integer().notNull(),
});
export const members = sqliteTable(
  "members",
  {
    session_id: text()
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    user_id: text().notNull(),
    name: text().notNull(),
    ready: integer().notNull().default(0),
    publish_ok: integer().notNull().default(0),
    joined_at: integer().notNull(),
    last_seen: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.session_id, t.user_id] }),
    index("idx_members_user").on(t.user_id),
  ],
);
export const takes = sqliteTable(
  "takes",
  {
    id: text().primaryKey(),
    session_id: text()
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    line_id: text().notNull(),
    user_id: text().notNull(),
    media_id: text()
      .notNull()
      .references(() => media.id),
    duration: real().notNull(),
    created_at: integer().notNull(),
  },
  (t) => [index("idx_takes_session_line").on(t.session_id, t.line_id)],
);
export const lineStates = sqliteTable(
  "line_states",
  {
    session_id: text()
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    line_id: text().notNull(),
    take_id: text().references(() => takes.id),
    status: text().notNull().default("recorded"),
  },
  (t) => [primaryKey({ columns: [t.session_id, t.line_id] })],
);
export const messages = sqliteTable(
  "messages",
  {
    id: text().primaryKey(),
    session_id: text()
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    user_id: text().notNull(),
    name: text().notNull(),
    text: text().notNull(),
    created_at: integer().notNull(),
  },
  (t) => [index("idx_messages_session_time").on(t.session_id, t.created_at)],
);
export const saved = sqliteTable(
  "saved",
  {
    user_id: text().notNull(),
    template_id: text().notNull(),
    created_at: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.user_id, t.template_id] })],
);
export const posts = sqliteTable(
  "posts",
  {
    id: text().primaryKey(),
    session_id: text().notNull(),
    user_id: text().notNull(),
    name: text().notNull(),
    title: text().notNull(),
    snapshot: text().notNull(),
    media_id: text()
      .notNull()
      .references(() => media.id),
    visibility: text().notNull(),
    created_at: integer().notNull(),
  },
  (t) => [index("idx_posts_visibility").on(t.visibility, t.created_at)],
);
export const reactions = sqliteTable(
  "reactions",
  {
    post_id: text()
      .notNull()
      .references(() => posts.id),
    user_id: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.post_id, t.user_id] })],
);
export const comments = sqliteTable(
  "comments",
  {
    id: text().primaryKey(),
    post_id: text()
      .notNull()
      .references(() => posts.id),
    user_id: text().notNull(),
    name: text().notNull(),
    text: text().notNull(),
    created_at: integer().notNull(),
  },
  (t) => [index("idx_comments_post").on(t.post_id, t.created_at)],
);
export const reports = sqliteTable("reports", {
  id: text().primaryKey(),
  user_id: text().notNull(),
  target_id: text().notNull(),
  reason: text().notNull(),
  status: text().notNull().default("open"),
  created_at: integer().notNull(),
});
export const processing = sqliteTable("processing", {
  media_id: text()
    .primaryKey()
    .references(() => media.id),
  status: text().notNull(),
  result: text(),
  updated_at: integer().notNull(),
});
