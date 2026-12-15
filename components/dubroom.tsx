"use client";
import GoogleLogin from "./google-login";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import {
  Mic2,
  Search,
  Upload,
  Captions,
  Bookmark,
  Users,
  Link2,
  X,
  LockKeyhole,
  Globe,
  Play,
  ChevronRight,
  Heart,
  Share2,
  Flag,
  Pencil,
  LogIn,
  Clock,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Toaster, toast } from "sonner";
import { scenes as initialScenes, time } from "@/lib/scenes";
import { starterScene } from "@/lib/starter-language";
import { api } from "@/lib/api-client";
import { useLocale } from "@/lib/locale";
import { Room } from "./room";
import { TemplateEditor, UploadScene } from "./template-editor";
import { Busy, Empty, SelectField } from "./shared";
import { ScriptPreview } from "./script-preview";
import { matchesQuery, readDestination, readInvitation } from "@/lib/catalog";
import type { Scene, User } from "@/lib/types";
const collections = [
  ["workshop", "All clips", "Усі кліпи"],
  ["templates", "My clips", "Мої кліпи"],
  ["saved", "Saved", "Збережене"],
] as const;
type Draft = {
  id: string;
  template_id?: string;
  title: string;
  phase: string;
  mode: string;
  image: string;
  approved: number;
  total: number;
  created_at: number;
};
type Post = {
  id: string;
  title: string;
  name: string;
  user_id: string;
  snapshot: Scene;
  media_id: string;
  visibility: string;
  likes: number;
  liked: boolean;
  created_at: number;
  comments?: { id: string; name: string; text: string }[];
};
type Bootstrap = {
  scenes: Scene[];
  user: User | null;
  saved: string[];
  sessions: Draft[];
  ai: boolean;
};
type SceneTool = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, boolean>;
  execute: (input: Record<string, unknown>) => unknown;
};
type ModelContext = {
  registerTool: (
    tool: SceneTool,
    options: { signal: AbortSignal },
  ) => void | Promise<void>;
};
const countForms = {
  scene: ["scene", "scenes", "сцена", "сцени", "сцен"],
  character: ["character", "characters", "персонаж", "персонажі", "персонажів"],
  line: ["line", "lines", "репліка", "репліки", "реплік"],
};
function pagePath(view: string) {
  return view === "workshop" ? "/" : `/?view=${encodeURIComponent(view)}`;
}

export default function DubRoom() {
  const editorGuard = useRef<((proceed: () => void) => void) | null>(null);
  const postRequest = useRef(0);
  const loadRequest = useRef(0);
  const { locale, setLocale, t, label, sceneText, message } = useLocale();
  const plurals = new Intl.PluralRules(locale);
  function countNoun(n: number, noun: keyof typeof countForms) {
    const [singular, plural, one, few, many] = countForms[noun];
    const form = plurals.select(n);
    return locale === "en"
      ? form === "one"
        ? singular
        : plural
      : form === "one"
        ? one
        : form === "few"
          ? few
          : many;
  }
  const [scenes, setScenes] = useState<Scene[]>(initialScenes),
    [user, setUser] = useState<User | null>(null),
    [saved, setSaved] = useState<string[]>([]),
    [drafts, setDrafts] = useState<Draft[]>([]),
    [posts, setPosts] = useState<Post[]>([]),
    [ai, setAi] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const [view, setView] = useState("workshop"),
    [search, setSearch] = useState(""),
    [genre, setGenre] = useState("All scenes"),
    [players, setPlayers] = useState("any"),
    [difficulty, setDifficulty] = useState("any"),
    [length, setLength] = useState("any"),
    [sort, setSort] = useState("default"),
    [advanced, setAdvanced] = useState(false),
    [selectedSource, setSelected] = useState<Scene | null>(null),
    [editing, setEditing] = useState<{
      scene: Scene;
      preview?: { video: string; reference?: string };
    } | null>(null),
    [upload, setUpload] = useState(false),
    [room, setRoom] = useState<{ id: string; invite?: string } | null>(null),
    [busy, setBusy] = useState(false),
    [profileName, setProfileName] = useState(""),
    [profileOpen, setProfileOpen] = useState(false),
    [post, setPost] = useState<Post | null>(null),
    [comment, setComment] = useState(""),
    [report, setReport] = useState<{ id: string; reason: string } | null>(null),
    [joinedUrl, setJoinedUrl] = useState(""),
    [joinOpen, setJoinOpen] = useState(false),
    [loadedFeed, setLoadedFeed] = useState(""),
    [feedError, setFeedError] = useState(""),
    [feedVersion, setFeedVersion] = useState(0),
    [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    const preview = editing?.preview;
    if (!preview) return;
    return () => {
      URL.revokeObjectURL(preview.video);
      if (preview.reference) URL.revokeObjectURL(preview.reference);
    };
  }, [editing]);
  const focused = view === "editor" || view === "room";
  const authenticatedView = ["saved", "dubs", "templates"].includes(view);
  const filterCount =
    [length, players, difficulty].filter((v) => v !== "any").length +
    Number(genre !== "All scenes") +
    Number(sort !== "default");
  const hasFilters = !!filterCount || !!search || genre !== "All scenes";
  const selected = selectedSource && sceneText(selectedSource);
  const searchRef = useRef<HTMLInputElement>(null);
  const notify = useCallback(
    (e: unknown) => {
      toast.error(
        e instanceof Error
          ? message(e.message)
          : t("Something went wrong. Try again.", "Щось пішло не так. Спробуй ще раз."),
      );
    },
    [message, t],
  );
  const [loginPath, setLoginPath] = useState<string | null>(null);
  const signIn = (returnTo?: string) =>
    setLoginPath(returnTo ?? window.location.pathname + window.location.search);
  const requireUser = (returnTo?: string) => {
    if (user) return true;
    if (!loading) signIn(returnTo);
    return false;
  };
  const openUploader = () => {
    if (requireUser("/?upload=1")) setUpload(true);
  };
  const load = useCallback(() => {
    const request = ++loadRequest.current;
    return api<Bootstrap>("bootstrap")
      .then((data) => {
        if (request !== loadRequest.current) return;
        setScenes(data.scenes);
        setUser(data.user);
        setSaved(data.saved);
        setDrafts(data.sessions);
        setAi(data.ai);
        setError("");
        return data;
      })
      .catch((e: Error) => {
        if (request === loadRequest.current) setError(e.message);
      })
      .finally(() => {
        if (request === loadRequest.current) setLoading(false);
      });
  }, []);
  const showPost = useCallback(
    async (id: string) => {
      const request = ++postRequest.current;
      try {
        const result = await api<Post>(`posts/${encodeURIComponent(id)}`);
        if (request !== postRequest.current) return;
        setPost(result);
        setComment("");
      } catch (e) {
        if (request === postRequest.current) notify(e);
      }
    },
    [notify],
  );

  function openPost(id: string) {
    window.history.replaceState({}, "", `/?dub=${encodeURIComponent(id)}`);
    void showPost(id);
  }

  useEffect(() => {
    let live = true;
    const dest = readDestination(window.location.search);
    void load().then(async (data) => {
      if (!live || !data) return;
      if (dest.room) {
        setRoom({ id: dest.room, invite: dest.invite });
        setView("room");
        return;
      }
      if (
        dest.view &&
        ["workshop", "saved", "templates", "community", "dubs"].includes(dest.view)
      )
        setView(dest.view);
      if (dest.dub) {
        try {
          const dub = await api<Post>(`posts/${dest.dub}`);
          if (live && readDestination(window.location.search).dub === dest.dub)
            setPost(dub);
        } catch (e) {
          if (live) setError((e as Error).message);
        }
      } else if (dest.scene) {
        try {
          const scene =
            data.scenes.find((s: Scene) => s.id === dest.scene) ??
            (await api<Scene>(`templates/${dest.scene}`));
          if (live && readDestination(window.location.search).scene === dest.scene)
            setSelected(scene);
        } catch (e) {
          if (live) setError((e as Error).message);
        }
      } else if (dest.upload && data.user) {
        setUpload(true);
        window.history.replaceState({}, "", "/");
      }
    });
    const hotkey = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        searchRef.current &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        !(e.target as HTMLElement)?.closest(
          "input,textarea,[contenteditable],[role=dialog]",
        )
      ) {
        e.preventDefault();
        searchRef.current.focus();
      }
    };
    window.addEventListener("keydown", hotkey);
    return () => {
      live = false;
      window.removeEventListener("keydown", hotkey);
    };
  }, [load]);

  const feedKey =
    view === "community" || (view === "dubs" && user)
      ? [view, user?.id, feedVersion].join("-")
      : "";
  const feedBusy = feedKey !== loadedFeed;
  useEffect(() => {
    if (!feedKey) return;
    let live = true;
    void api<Post[]>(view === "dubs" ? "feed?mine=1" : "feed")
      .then((items) => {
        if (!live) return;
        setPosts(items);
        setFeedError("");
        setLoadedFeed(feedKey);
      })
      .catch((e: Error) => {
        if (!live) return;
        setPosts([]);
        setFeedError(e.message);
        setLoadedFeed(feedKey);
      });
    return () => {
      live = false;
    };
  }, [feedKey, view]);

  function clearFilters() {
    setSearch("");
    setGenre("All scenes");
    setPlayers("any");
    setDifficulty("any");
    setLength("any");
    setSort("default");
  }
  function navigate(next: string, bypass = false) {
    if (!bypass && editorGuard.current) {
      editorGuard.current(() => navigate(next, true));
      return;
    }
    postRequest.current++;
    setLoadedFeed("");
    setView(next);
    setRoom(null);
    setSelected(null);
    setPost(null);
    setEditing(null);
    setAdvanced(false);
    clearFilters();
    window.history.replaceState({}, "", pagePath(next));
    if (["workshop", "dubs", "templates", "saved"].includes(next)) void load();
    window.scrollTo(0, 0);
  }
  function openScene(s: Scene) {
    setSelected(s);
    window.history.replaceState({}, "", `/?scene=${encodeURIComponent(s.id)}`);
  }
  async function createSession(
    s: Scene,
    solo: boolean,
    mode = "studio",
    postId?: string,
  ) {
    if (busy || !requireUser(postId ? `/?dub=${postId}` : `/?scene=${s.id}`)) return;
    setBusy(true);
    try {
      const result = await api<{ id: string }>("sessions", {
        templateId: s.id,
        solo,
        mode,
        postId,
        locale,
      });
      setSelected(null);
      setPost(null);
      setEditing(null);
      window.scrollTo(0, 0);
      setRoom({ id: result.id });
      setView("room");
      window.history.replaceState({}, "", `/?room=${encodeURIComponent(result.id)}`);
      void load();
    } catch (e) {
      notify(e);
    } finally {
      setBusy(false);
    }
  }
  async function saveScene(s: Scene) {
    if (!requireUser(`/?scene=${s.id}`)) return;
    const next = !saved.includes(s.id);
    try {
      await api("saved", { id: s.id, saved: next });
      setSaved((v) =>
        next ? [...v.filter((id) => id !== s.id), s.id] : v.filter((id) => id !== s.id),
      );
      if (next && !scenes.some((scene) => scene.id === s.id)) void load();
      toast.success(
        next
          ? t("Scene saved", "Сцену збережено")
          : t("Scene removed from saved scenes", "Сцену прибрано зі збереженого"),
      );
    } catch (e) {
      notify(e);
    }
  }
  async function share(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("Link copied", "Посилання скопійовано"));
    } catch {
      toast.info(url, { duration: 10000 });
    }
  }
  function resume(d: Draft) {
    setRoom({ id: d.id });
    window.scrollTo(0, 0);
    setView("room");
    window.history.replaceState({}, "", `/?room=${d.id}`);
  }
  function draftTitle(d: Draft) {
    const starter = initialScenes.find((scene) => scene.id === d.template_id);
    if (starter && [starter.title, starterScene(starter, "uk").title].includes(d.title))
      return sceneText(starter).title;
    return d.title;
  }
  const matchesSearch = useCallback(
    (source: Scene, query: string) => {
      return matchesQuery(sceneText(source), query, label);
    },
    [label, sceneText],
  );
  const searchFromTool = useEffectEvent((query: string) => {
    if (view !== "workshop") navigate("workshop");
    else clearFilters();
    setSearch(query);
  });
  const previewFromTool = useEffectEvent((scene: Scene) => openScene(scene));
  useEffect(() => {
    if (focused || upload || selected || post || joinOpen || profileOpen || report)
      return;
    const context = (document as Document & { modelContext?: ModelContext }).modelContext;
    if (!context?.registerTool) return;
    const controller = new AbortController();
    const register = async (tool: SceneTool) => {
      try {
        await context.registerTool(tool, { signal: controller.signal });
      } catch {
        // WebMCP is optional. The catalog also works without this browser API.
      }
    };
    void register({
      name: "dubroom_search_scenes",
      title: t("Search DubRoom scenes", "Пошук сцен DubRoom"),
      description: t(
        "Search available workshop scenes by title, character, genre, or tag. Updates the visible catalog filter.",
        "Шукати доступні сцени за назвою, персонажем, жанром або тегом. Оновлює пошук у каталозі.",
      ),
      inputSchema: {
        type: "object",
        properties: { query: { type: "string", maxLength: 100 } },
        required: ["query"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      execute(input) {
        if (
          !input ||
          Object.keys(input).length !== 1 ||
          typeof input.query !== "string" ||
          input.query.length > 100
        )
          throw new Error(
            t(
              "Enter a search query of up to 100 characters.",
              "Запит має бути рядком до 100 символів.",
            ),
          );
        const query = input.query;
        searchFromTool(query);
        return scenes
          .filter((s) => matchesSearch(s, query))
          .map((s) => ({
            id: s.id,
            title: sceneText(s).title,
            duration: s.duration,
            characters: s.characters.length,
          }));
      },
    });
    void register({
      name: "dubroom_open_scene",
      title: t("Open scene preview", "Переглянути сцену"),
      description: t(
        "Preview an available scene without creating a room or activating the microphone.",
        "Відкрити попередній перегляд доступної сцени без створення кімнати чи ввімкнення мікрофона.",
      ),
      inputSchema: {
        type: "object",
        properties: { sceneId: { type: "string" } },
        required: ["sceneId"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      execute(input) {
        if (typeof input?.sceneId !== "string" || Object.keys(input).length !== 1)
          throw new Error(t("sceneId is required.", "Потрібно вказати sceneId."));
        const scene = scenes.find((s) => s.id === input.sceneId);
        if (!scene) throw new Error(t("Scene not found.", "Сцену не знайдено."));
        previewFromTool(scene);
        return { id: scene.id, title: sceneText(scene).title, opened: true };
      },
    });
    return () => controller.abort();
  }, [
    scenes,
    matchesSearch,
    sceneText,
    t,
    focused,
    upload,
    selected,
    post,
    joinOpen,
    profileOpen,
    report,
  ]);
  const filtered = scenes
    .filter(
      (s) =>
        (view !== "saved" || saved.includes(s.id)) &&
        (view !== "templates" || Boolean(user && s.owner === user.id)) &&
        (genre === "All scenes" || s.genre === genre) &&
        (players === "any" ||
          (players === "group"
            ? s.characters.length >= 3
            : s.characters.length === Number(players))) &&
        (difficulty === "any" || s.difficulty === difficulty) &&
        (length === "any" ||
          (length === "long" ? s.duration > 300 : s.duration <= Number(length))) &&
        matchesSearch(s, search),
    )
    .sort((a, b) =>
      sort === "lines"
        ? a.lines.length - b.lines.length
        : sort === "long"
          ? b.duration - a.duration
          : sort === "short"
            ? a.duration - b.duration
            : sort === "characters"
              ? b.characters.length - a.characters.length
              : 0,
    );
  const [liking, setLiking] = useState<string | null>(null);
  async function toggleLike(p: Post) {
    if (liking || !requireUser(`/?dub=${p.id}`)) return;
    setLiking(p.id);
    try {
      await api(`posts/${p.id}/like`, { liked: !p.liked });
      const update = (x: Post) =>
        x.id !== p.id
          ? x
          : {
              ...x,
              liked: !p.liked,
              likes: Math.max(0, p.likes + (p.liked ? -1 : 1)),
            };
      setPosts((items) => items.map(update));
      setPost((item) => item && update(item));
    } catch (e) {
      notify(e);
    } finally {
      setLiking(null);
    }
  }
  function postCard(p: Post) {
    return (
      <PostCard
        key={p.id}
        post={p}
        onOpen={() => openPost(p.id)}
        onLike={() => toggleLike(p)}
      />
    );
  }
  const feedsStatus = feedBusy ? (
    <Busy />
  ) : feedError ? (
    <div className="inline-error" role="alert">
      {message(feedError)}
      <Button variant="ghost" onClick={() => setFeedVersion((v) => v + 1)}>
        {t("Try again", "Повторити")}
      </Button>
    </div>
  ) : null;
  function sceneCard(source: Scene) {
    const s = sceneText(source);
    const bookmarked = saved.includes(s.id);
    return (
      <article className="clip-card" key={s.id}>
        <button
          className="clip-open"
          onClick={() => openScene(source)}
          aria-label={t(`Open ${s.title}`, `Відкрити ${s.title}`)}
        >
          <span className="clip-still">
            <img
              src={s.image || "/favicon.svg"}
              alt=""
              loading="lazy"
              onError={(event) => {
                event.currentTarget.src = "/favicon.svg";
              }}
            />
            <span className="open-symbol">
              <Play size={22} fill="currentColor" />
            </span>
            <time>{time(s.duration)}</time>
          </span>
          <strong>{s.title}</strong>
          <span className="clip-meta">
            <span>
              <Captions size={16} />
              {s.lines.length} {countNoun(s.lines.length, "line")}
            </span>
            <span>
              <Users size={15} />
              {s.characters.length} {countNoun(s.characters.length, "character")}
            </span>
            <span>{label(s.genre)}</span>
          </span>
        </button>
        <button
          className="clip-save"
          aria-pressed={bookmarked}
          aria-label={
            t(
              bookmarked ? "Unsave" : "Save",
              bookmarked ? "Прибрати зі збереженого" : "Зберегти",
            ) +
            " " +
            s.title
          }
          onClick={() => saveScene(s)}
        >
          <Bookmark size={18} fill={bookmarked ? "currentColor" : "none"} />
        </button>
      </article>
    );
  }
  const library = collections.some(([key]) => key === view);
  return (
    <>
      <Toaster theme="dark" position="bottom-center" richColors />
      <div className={`app-main${focused ? " studio-view" : ""}`} data-view={view}>
        <header className="masthead">
          <div>
            <button
              type="button"
              className="wordmark"
              disabled={view === "room"}
              onClick={() => navigate("workshop")}
            >
              <img src="/favicon.svg" alt="" width="34" height="34" />
              DubRoom
            </button>
            {focused ? (
              <span className="studio-context">
                {view === "room"
                  ? t("Recording studio", "Студія дубляжу")
                  : t("Scene editor", "Редактор сцени")}
              </span>
            ) : (
              <nav>
                <button
                  aria-current={library ? "page" : undefined}
                  onClick={() => navigate("workshop")}
                >
                  {t("Library", "Бібліотека")}
                </button>
                <button
                  aria-current={view === "dubs" ? "page" : undefined}
                  onClick={() => navigate("dubs")}
                >
                  {t("My dubs", "Мої озвучення")}
                </button>
              </nav>
            )}
            <section>
              {!focused && (
                <button
                  className="join-link"
                  onClick={() => setJoinOpen(true)}
                  aria-label={t("Join a room", "Увійти в кімнату")}
                >
                  <Link2 size={18} />
                  <span>{t("Join a room", "Увійти в кімнату")}</span>
                </button>
              )}
              <button
                className="language-choice"
                title={t("Українська", "English")}
                aria-label={t("Switch to Ukrainian", "Перейти на англійську")}
                onClick={() => setLocale(locale === "en" ? "uk" : "en")}
              >
                <Globe size={16} /> {locale === "en" ? "EN" : "UA"}
              </button>
              {!focused &&
                (user ? (
                  <button
                    className="user-initial"
                    title={user.name}
                    aria-label={t("My profile", "Мій профіль")}
                    onClick={() => {
                      setProfileName(user.name);
                      setProfileOpen(true);
                    }}
                  >
                    {user.name.slice(0, 1).toUpperCase()}
                  </button>
                ) : (
                  <button className="signin" onClick={() => signIn()} disabled={loading}>
                    {t("Sign in", "Увійти")}
                  </button>
                ))}
            </section>
          </div>
        </header>
        <main className="workspace">
          {error && (
            <div className="inline-error" role="alert">
              {message(error)}
              <Button
                variant="ghost"
                onClick={() => {
                  if (
                    readDestination(window.location.search).scene ||
                    readDestination(window.location.search).dub
                  )
                    window.location.reload();
                  else void load();
                }}
              >
                {t("Try again", "Повторити")}
              </Button>
            </div>
          )}
          {library && (
            <div className="library-head">
              <div className="library-title">
                <div>
                  <h1>{t("Scene library", "Бібліотека сцен")}</h1>
                  <p>
                    {t(
                      "Choose a clip to dub solo or with friends.",
                      "Обери кліп для озвучення соло або з друзями.",
                    )}
                  </p>
                </div>
                <Button disabled={loading} onClick={openUploader}>
                  <Upload size={18} />
                  {t("Upload clip", "Завантажити кліп")}
                </Button>
              </div>
              <div className="library-tools">
                <nav>
                  {collections.map(([key, en, uk]) => (
                    <button
                      key={key}
                      aria-pressed={view === key}
                      onClick={() => navigate(key)}
                    >
                      {t(en, uk)}
                    </button>
                  ))}
                </nav>
                <div className="library-search">
                  <label>
                    <Search size={18} />
                    <input
                      value={search}
                      ref={searchRef}
                      onChange={(e) => setSearch(e.target.value)}
                      aria-label={t("Search scenes", "Пошук сцен")}
                      placeholder={t(
                        "Search clips, roles, lines…",
                        "Пошук кліпів, ролей, реплік…",
                      )}
                    />
                    {search ? (
                      <button
                        aria-label={t("Clear search", "Очистити пошук")}
                        onClick={() => setSearch("")}
                      >
                        <X size={16} />
                      </button>
                    ) : (
                      <kbd>/</kbd>
                    )}
                  </label>
                  <Button
                    variant="outline"
                    aria-expanded={advanced}
                    onClick={() => setAdvanced(!advanced)}
                  >
                    <SlidersHorizontal />
                    {t("Filters", "Фільтри")}
                    {filterCount > 0 && " · " + filterCount}
                  </Button>
                </div>
              </div>
            </div>
          )}
          {authenticatedView && !user ? (
            loading ? (
              <Busy />
            ) : (
              <Empty
                title={t("Your library", "Твоя бібліотека")}
                action={
                  <Button onClick={() => signIn()}>
                    <LogIn />
                    {t("Sign in", "Увійти")}
                  </Button>
                }
              >
                {t(
                  "Sign in to see your templates, saved scenes and recordings.",
                  "Увійди, щоб побачити власні сцени, збережені роботи й записи.",
                )}
              </Empty>
            )
          ) : view === "room" && room ? (
            user ? (
              <Room
                key={room.id}
                id={room.id}
                invite={room.invite}
                user={user}
                onExit={() => navigate("dubs")}
                onRematch={(s, solo) => createSession(s, solo)}
                onPublished={(id) => {
                  navigate("dubs");
                  openPost(id);
                }}
              />
            ) : loading ? (
              <Busy />
            ) : (
              <Empty
                title={t("Your role is waiting", "Твоя роль уже чекає")}
                action={
                  <Button onClick={() => signIn()}>
                    <LogIn />
                    {t("Sign in and join", "Увійти та приєднатися")}
                  </Button>
                }
              >
                {t(
                  "Sign in to open this private room.",
                  "Увійди, щоб відкрити приватну кімнату.",
                )}
              </Empty>
            )
          ) : view === "editor" && editing ? (
            <TemplateEditor
              key={editing.scene.id || editing.scene.video}
              initial={editing.scene}
              preview={editing.preview}
              ai={ai}
              leaveGuard={editorGuard}
              onClose={() => navigate("templates", true)}
              onSaved={(s) => {
                void load();
                clearFilters();
                setAdvanced(false);
                window.scrollTo(0, 0);
                setEditing(null);
                setView("templates");
                openScene(s);
                toast.success(
                  t(
                    `Scene saved · version ${s.version}`,
                    `Сцену збережено · версія ${s.version}`,
                  ),
                );
              }}
            />
          ) : ["workshop", "saved", "templates"].includes(view) ? (
            <>
              <section className="shelf">
                {advanced && (
                  <div className="refinements">
                    <SelectField
                      label={t("Genre", "Жанр")}
                      value={genre}
                      onChange={setGenre}
                      options={["All scenes", ...new Set(scenes.map((s) => s.genre))].map(
                        (value) => ({
                          value,
                          label:
                            value === "All scenes"
                              ? t("Any genre", "Усі жанри")
                              : label(value),
                        }),
                      )}
                    />
                    <SelectField
                      label={t("Sort by", "Сортування")}
                      value={sort}
                      onChange={setSort}
                      options={[
                        {
                          value: "default",
                          label: t("Default order", "За замовчуванням"),
                        },
                        { value: "short", label: t("Shortest first", "Спершу короткі") },
                        { value: "long", label: t("Longest first", "Спершу довгі") },
                        { value: "lines", label: t("Fewest lines", "Менше реплік") },
                        {
                          value: "characters",
                          label: t("Most characters", "Більше персонажів"),
                        },
                      ]}
                    />
                    <SelectField
                      label={t("Number of characters", "Кількість персонажів")}
                      value={players}
                      onChange={setPlayers}
                      options={[
                        {
                          value: "any",
                          label: t("Any number of characters", "Усі персонажі"),
                        },
                        {
                          value: "1",
                          label: t("One character", "Один персонаж"),
                        },
                        {
                          value: "2",
                          label: t("Two characters", "Два персонажі"),
                        },
                        {
                          value: "group",
                          label: t("3+ characters", "3+ персонажі"),
                        },
                      ]}
                    />
                    <SelectField
                      label={t("Scene difficulty", "Складність сцени")}
                      value={difficulty}
                      onChange={setDifficulty}
                      options={[
                        {
                          value: "any",
                          label: t("Any difficulty", "Будь-яка складність"),
                        },
                        ...["Easy", "Medium", "Hard"].map((value) => ({
                          value,
                          label: label(value),
                        })),
                      ]}
                    />
                    <SelectField
                      label={t("Scene length", "Тривалість сцени")}
                      value={length}
                      onChange={setLength}
                      options={[
                        {
                          value: "any",
                          label: t("Any length", "Будь-яка тривалість"),
                        },
                        {
                          value: "30",
                          label: t("Up to 30 seconds", "До 30 секунд"),
                        },
                        {
                          value: "60",
                          label: t("Up to one minute", "До хвилини"),
                        },
                        { value: "300", label: t("Up to 5 minutes", "До 5 хвилин") },
                        { value: "long", label: t("Over 5 minutes", "Понад 5 хвилин") },
                      ]}
                    />
                    <Button variant="ghost" onClick={clearFilters}>
                      {t("Reset", "Скинути")}
                    </Button>
                  </div>
                )}
                <div className="clip-grid">{filtered.map(sceneCard)}</div>
                {!filtered.length && hasFilters ? (
                  <Empty
                    title={t("No matching scenes", "Немає збігів")}
                    action={
                      <Button onClick={clearFilters}>
                        {t("Clear search and filters", "Скинути пошук і фільтри")}
                      </Button>
                    }
                  >
                    {t(
                      "Try another keyword or remove a filter.",
                      "Спробуй інше слово або прибери частину фільтрів.",
                    )}
                  </Empty>
                ) : (
                  !filtered.length && (
                    <Empty
                      title={
                        view === "saved"
                          ? t("Save a scene for later", "Збережи щось на потім")
                          : view === "templates"
                            ? t("Your first scene goes here", "Тут буде твоя перша сцена")
                            : t("No matching scenes", "Такої сцени ще немає")
                      }
                      action={
                        <Button
                          onClick={() =>
                            view === "templates" ? openUploader() : navigate("workshop")
                          }
                        >
                          {view === "templates"
                            ? t("Upload a clip", "Завантажити кліп")
                            : t("Open library", "Відкрити бібліотеку")}
                        </Button>
                      }
                    >
                      {view === "saved"
                        ? t(
                            "Select the bookmark on any scene to save it here.",
                            "Натисни закладку на будь-якій сцені.",
                          )
                        : view === "templates"
                          ? t(
                              "Add a clip, characters, and a few lines.",
                              "Додай кліп, персонажів і кілька реплік.",
                            )
                          : t(
                              "Try another search or change the filters.",
                              "Спробуй інший запит або зміни фільтри.",
                            )}
                    </Empty>
                  )
                )}
              </section>
            </>
          ) : view === "dubs" ? (
            <>
              <div className="page-heading">
                <h1>{t("My dubs", "Мої озвучення")}</h1>
              </div>
              <Tabs defaultValue="sessions">
                <TabsList>
                  <TabsTrigger value="sessions">
                    {t("Sessions and drafts", "Сесії та чернетки")}
                  </TabsTrigger>
                  <TabsTrigger value="published">
                    {t("Saved dubs", "Збережені озвучення")}
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="sessions">
                  <div className="draft-list">
                    {drafts.map((d) => (
                      <button className="draft-card" key={d.id} onClick={() => resume(d)}>
                        <img src={d.image || "/favicon.svg"} alt="" />
                        <div>
                          <span className="eyebrow">
                            {d.phase === "premiere"
                              ? t("READY TO WATCH", "ГОТОВО ДО ПЕРЕГЛЯДУ")
                              : d.phase === "lobby"
                                ? t("ROOM", "КІМНАТА")
                                : t("RECORDING IN PROGRESS", "ЗАПИС ТРИВАЄ")}
                          </span>
                          <h3>{draftTitle(d)}</h3>
                          <p>
                            {d.approved}/{d.total} {countNoun(d.total, "line")} ·{" "}
                            {new Date(d.created_at).toLocaleDateString(locale)}
                          </p>
                        </div>
                        <span className="draft-progress">
                          <span
                            style={{
                              width: `${(d.approved / Math.max(1, d.total)) * 100}%`,
                            }}
                          />
                        </span>
                        <ChevronRight />
                      </button>
                    ))}
                  </div>
                  {!drafts.length && (
                    <Empty
                      title={t("No recordings yet", "Записів ще немає")}
                      action={
                        <Button onClick={() => navigate("workshop")}>
                          {t("Choose a scene", "Обрати сцену")}
                        </Button>
                      }
                    >
                      {t(
                        "Start a dub and your progress will appear here.",
                        "Почни озвучення — ми збережемо прогрес тут.",
                      )}
                    </Empty>
                  )}
                </TabsContent>
                <TabsContent value="published">
                  {feedsStatus}
                  <div className="scene-grid">
                    {!feedBusy &&
                      posts.filter((p) => p.user_id === user?.id).map(postCard)}
                  </div>
                  {!feedsStatus && !posts.some((p) => p.user_id === user?.id) && (
                    <Empty title={t("No saved dubs yet", "Ще немає збережених робіт")}>
                      {t(
                        "Save a video after the premiere to see it here.",
                        "Збережи відео після прем’єри, щоб воно з’явилося тут.",
                      )}
                    </Empty>
                  )}
                </TabsContent>
              </Tabs>
            </>
          ) : view === "community" ? (
            <>
              <div className="page-heading">
                <h1>{t("Community dubs", "Озвучення спільноти")}</h1>
              </div>
              {feedsStatus}
              <div className="community-grid scene-grid">
                {!feedBusy &&
                  posts.filter((p) => p.visibility === "public").map(postCard)}
              </div>
              {!feedsStatus && !posts.some((p) => p.visibility === "public") && (
                <Empty title={t("No public dubs yet", "Поки немає публічних озвучень")}>
                  {t(
                    "Shared videos will appear here.",
                    "Тут з’являться опубліковані відео.",
                  )}
                </Empty>
              )}
            </>
          ) : null}
          {!focused && (
            <footer className="page-footer">
              <button
                onClick={() => navigate(view === "community" ? "workshop" : "community")}
              >
                {view === "community"
                  ? t("Library", "Бібліотека")
                  : t("Community dubs", "Озвучення спільноти")}
              </button>
              <a
                href="https://studio.blender.org/films/"
                target="_blank"
                rel="noreferrer"
              >
                {t(
                  "Blender films · Creative Commons",
                  "Відео Blender · Creative Commons",
                )}
              </a>
            </footer>
          )}
        </main>
      </div>
      <Dialog open={!!loginPath} onOpenChange={(open) => { if (!open) setLoginPath(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Sign in to DubRoom", "Увійти в DubRoom")}</DialogTitle>
            <DialogDescription>{t("Use your Google account to record and save scenes.", "Увійди через Google, щоб записувати та зберігати сцени.")}</DialogDescription>
          </DialogHeader>
          {loginPath && <GoogleLogin returnTo={loginPath} />}
        </DialogContent>
      </Dialog>
      
      <Dialog
        open={!!selected}
        onOpenChange={(v) => {
          if (!v) {
            setSelected(null);
            if (!room) window.history.replaceState({}, "", pagePath(view));
          }
        }}
      >
        <DialogContent className="scene-dialog">
          {selected && (
            <>
              <DialogHeader>
                <div className="dialog-kicker">
                  {label(selected.genre)} · {label(selected.language)} ·{" "}
                  {label(selected.difficulty)}
                </div>
                <DialogTitle>{selected.title}</DialogTitle>
                <DialogDescription>
                  {selected.description || selected.author}
                </DialogDescription>
              </DialogHeader>
              <ScriptPreview key={selected.id} scene={selected} />
              <div className="detail-stats">
                <span>
                  <Clock size={16} />
                  {time(selected.duration)}
                </span>
                <span>
                  <Users size={16} />
                  {selected.characters.length}{" "}
                  {countNoun(selected.characters.length, "character")}
                </span>
                <span>
                  <Mic2 size={16} />
                  {selected.lines.length} {countNoun(selected.lines.length, "line")}
                </span>
                {selected.owner && (
                  <span>
                    v{selected.version} · {selected.author}
                  </span>
                )}
              </div>
              <div className="detail-actions">
                <Button
                  onClick={() => createSession(selected, true)}
                  disabled={busy || loading}
                >
                  <Mic2 />
                  {t("Dub solo", "Озвучити соло")}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => createSession(selected, false)}
                  disabled={busy || loading}
                >
                  <Users />
                  {t("With friends", "З друзями")}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-pressed={saved.includes(selected.id)}
                  aria-label={
                    saved.includes(selected.id)
                      ? t("Remove from saved scenes", "Прибрати зі збереженого")
                      : t("Save scene", "Зберегти сцену")
                  }
                  onClick={() => saveScene(selected)}
                >
                  <Bookmark
                    fill={saved.includes(selected.id) ? "currentColor" : "none"}
                  />
                </Button>
              </div>
              <div className="detail-footer">
                {(!selected.owner || selected.owner === user?.id) && (
                  <button
                    onClick={() => {
                      if (requireUser()) {
                        window.history.replaceState({}, "", "/");
                        setEditing({ scene: selected });
                        window.scrollTo(0, 0);
                        setSelected(null);
                        setView("editor");
                      }
                    }}
                  >
                    <Pencil size={14} />
                    {t("Edit script", "Змінити сценарій")}
                  </button>
                )}
                {selected.visibility !== "private" && (
                  <button
                    onClick={() =>
                      share(
                        `${window.location.origin}/?scene=${encodeURIComponent(selected.id)}`,
                      )
                    }
                  >
                    <Share2 size={14} />
                    {t("Share", "Поділитися")}
                  </button>
                )}
                {selected.source.startsWith("https://") && (
                  <a href={selected.source} target="_blank" rel="noreferrer">
                    {selected.license}
                  </a>
                )}
                <button
                  aria-label={t("Report scene", "Поскаржитися на сцену")}
                  onClick={() => {
                    if (requireUser()) setReport({ id: selected.id, reason: "" });
                  }}
                >
                  <Flag size={14} />
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      <UploadScene
        open={upload}
        onClose={() => setUpload(false)}
        onUploaded={(scene, video, reference) => {
          setUpload(false);
          window.history.replaceState({}, "", "/");
          window.scrollTo(0, 0);
          // Keep object URLs out of the scene sent to the server.
          setEditing({
            scene,
            preview: {
              video: URL.createObjectURL(video),
              reference: reference && URL.createObjectURL(reference),
            },
          });
          setView("editor");
          setRoom(null);
        }}
      />
      <Dialog open={profileOpen} onOpenChange={setProfileOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("My profile", "Мій профіль")}</DialogTitle>
            <DialogDescription>
              {t(
                "People in your rooms and in the community will see this name.",
                "Його бачитимуть учасники твоїх кімнат і автори спільноти.",
              )}
            </DialogDescription>
          </DialogHeader>
          <label className="field">
            {t("Name", "Ім’я")}
            <Input
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              maxLength={50}
            />
          </label>
          <Button
            disabled={busy || profileName.trim().length < 2}
            onClick={async () => {
              setBusy(true);
              try {
                const result = await api<{ user: User }>("profile", {
                  name: profileName,
                });
                setUser(result.user);
                setProfileOpen(false);
                toast.success(t("Profile updated", "Профіль оновлено"));
              } catch (e) {
                notify(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("Save", "Зберегти")}
          </Button>
          <form method="post" action="/api/auth/logout">
            <button type="submit" className="signout-link">
              {t("Sign out", "Вийти з облікового запису")}
            </button>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={joinOpen} onOpenChange={setJoinOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Have a room invitation?", "Тебе вже чекають?")}</DialogTitle>
            <DialogDescription>
              {t(
                "Paste the invitation link from the room host.",
                "Встав посилання-запрошення від ведучого кімнати.",
              )}
            </DialogDescription>
          </DialogHeader>
          <form
            className="join-form"
            onSubmit={(e) => {
              e.preventDefault();
              const target = readInvitation(joinedUrl, window.location.origin);
              if (!target) {
                toast.error(
                  t(
                    "Paste the complete invitation from this DubRoom site.",
                    "Потрібне повне запрошення з цього сайту DubRoom.",
                  ),
                );
                return;
              }
              window.history.replaceState(
                {},
                "",
                `/?room=${target.id}&invite=${target.invite}`,
              );
              setRoom(target);
              setView("room");
              setJoinOpen(false);
              setJoinedUrl("");
              window.scrollTo(0, 0);
            }}
          >
            <Input
              aria-label={t("Room invitation", "Запрошення до кімнати")}
              value={joinedUrl}
              onChange={(e) => setJoinedUrl(e.target.value)}
              placeholder={t("DubRoom link", "Посилання DubRoom")}
            />
            <Button type="submit" disabled={!joinedUrl.trim()}>
              {t("Join room", "Приєднатися")}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!post}
        onOpenChange={(v) => {
          if (!v) {
            postRequest.current++;
            setPost(null);
            window.history.replaceState({}, "", pagePath(view));
          }
        }}
      >
        <DialogContent className="post-dialog">
          {post && (
            <>
              <DialogHeader>
                <DialogTitle>{post.title}</DialogTitle>
                <DialogDescription>
                  {t("Dubbed by", "Озвучення")} {post.name} ·{" "}
                  {post.visibility === "public"
                    ? t("Community", "Спільнота")
                    : post.visibility === "unlisted"
                      ? t("Unlisted", "За посиланням")
                      : t("Private", "Приватне")}
                </DialogDescription>
              </DialogHeader>
              <video
                src={`/api/media/${post.media_id}`}
                controls
                playsInline
                poster={post.snapshot.image || undefined}
              />
              <div className="button-row">
                <Button
                  disabled={busy}
                  onClick={() => createSession(post.snapshot, true, "studio", post.id)}
                >
                  <Mic2 />
                  {t("Make your own version", "Створити свою версію")}
                </Button>
                {post.visibility !== "private" && (
                  <Button
                    variant="secondary"
                    onClick={() => share(`${window.location.origin}/?dub=${post.id}`)}
                  >
                    <Share2 />
                    {t("Share", "Поділитися")}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  aria-label={t("Like dub", "Вподобати озвучення")}
                  aria-pressed={!!post.liked}
                  disabled={!!liking}
                  onClick={() => toggleLike(post)}
                >
                  <Heart fill={post.liked ? "currentColor" : "none"} /> {post.likes}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("Report dub", "Поскаржитися на озвучення")}
                  onClick={() => {
                    if (requireUser()) setReport({ id: post.id, reason: "" });
                  }}
                >
                  <Flag />
                </Button>
              </div>
              <div className="post-comments">
                {post.comments?.map((c) => (
                  <p key={c.id}>
                    <b>{c.name}</b> {c.text}
                  </p>
                ))}
              </div>
              <form
                className="chat-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (submitting || !requireUser() || !comment.trim()) return;
                  setSubmitting(true);
                  try {
                    await api(`posts/${post.id}/comment`, { text: comment });
                    if (readDestination(window.location.search).dub === post.id)
                      await showPost(post.id);
                  } catch (e) {
                    notify(e);
                  } finally {
                    setSubmitting(false);
                  }
                }}
              >
                <Input
                  aria-label={t("Comment", "Коментар")}
                  placeholder={t(
                    "What did you think of this version?",
                    "Що скажеш про цю версію?",
                  )}
                  disabled={submitting}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  maxLength={1000}
                />
                <Button type="submit" disabled={submitting || !comment.trim()}>
                  {t("Send", "Надіслати")}
                </Button>
              </form>
              {post.user_id === user?.id && post.visibility !== "private" && (
                <Button
                  variant="ghost"
                  onClick={async () => {
                    try {
                      await api(`posts/${post.id}`, undefined, "DELETE");
                      setPost((current) =>
                        current?.id === post.id
                          ? { ...current, visibility: "private" }
                          : current,
                      );
                      setPosts((p) =>
                        p.map((x) =>
                          x.id === post.id ? { ...x, visibility: "private" } : x,
                        ),
                      );
                      toast.success(
                        t("This dub is now private", "Озвучення тепер приватне"),
                      );
                    } catch (e) {
                      notify(e);
                    }
                  }}
                >
                  {t("Make private", "Зробити приватним")}
                </Button>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!report}
        onOpenChange={(v) => {
          if (!v) setReport(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Report a problem", "Повідомити про проблему")}</DialogTitle>
            <DialogDescription>
              {t(
                "Describe the issue or any rights concerns with this content. Your report will be saved for review.",
                "Опиши порушення або питання щодо прав на цей контент. Звернення буде збережено для перевірки.",
              )}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label={t("Reason for report", "Причина скарги")}
            value={report?.reason || ""}
            onChange={(e) =>
              setReport((r) => (r ? { ...r, reason: e.target.value } : null))
            }
            maxLength={2000}
          />
          <Button
            disabled={!report || report.reason.trim().length < 10 || busy}
            onClick={async () => {
              if (!report) return;
              setBusy(true);
              try {
                await api("report", {
                  targetId: report.id,
                  reason: report.reason,
                });
                setReport(null);
                toast.success(t("Report saved", "Звернення збережено"));
              } catch (e) {
                notify(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("Send report", "Надіслати звернення")}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
function PostCard({
  post,
  onOpen,
  onLike,
}: {
  post: Post;
  onOpen: () => void;
  onLike: () => void;
}) {
  const { t } = useLocale();
  return (
    <article className="scene-card">
      <div className="scene-image">
        <img src={post.snapshot.image || "/favicon.svg"} alt={post.title} />
        <button
          className="scene-play"
          style={{ opacity: 1 }}
          onClick={onOpen}
          aria-label={t(`Watch ${post.title}`, `Дивитися ${post.title}`)}
        >
          <span>
            <Play fill="currentColor" size={20} />
          </span>
        </button>
        <span className="scene-genre">
          {post.visibility === "private" ? (
            <>
              <LockKeyhole size={13} />
              {t("Private", "Приватне")}
            </>
          ) : post.visibility === "unlisted" ? (
            <>
              <Link2 size={13} />
              {t("Unlisted", "За посиланням")}
            </>
          ) : (
            <>
              <Globe size={13} />
              {t("Community", "Спільнота")}
            </>
          )}
        </span>
        <span className="duration">{time(post.snapshot.duration)}</span>
      </div>
      <div className="scene-info">
        <h3>
          <button onClick={onOpen}>{post.title}</button>
        </h3>
        <div className="scene-bottom">
          <span>{post.name}</span>
          <button
            className={post.liked ? "liked" : ""}
            aria-pressed={!!post.liked}
            onClick={onLike}
            aria-label={t("Like dub", "Вподобати озвучення")}
          >
            <Heart size={15} fill={post.liked ? "currentColor" : "none"} />
            {post.likes || 0}
          </button>
        </div>
      </div>
    </article>
  );
}
