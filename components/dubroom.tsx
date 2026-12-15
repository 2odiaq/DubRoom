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
  Plus,
  Compass,
  Bookmark,
  Clapperboard,
  Users,
  Trophy,
  Link2,
  X,
  LockKeyhole,
  Globe,
  Headphones,
  Play,
  ChevronRight,
  Sparkles,
  AudioLines,
  Heart,
  Share2,
  Flag,
  Pencil,
  LogIn,
  Settings2,
  Languages,
  Clock,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sidebar,
  SidebarProvider,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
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
const nav: [LucideIcon, string, string, string][] = [
  [Compass, "Workshop", "Майстерня", "workshop"],
  [Trophy, "Challenges", "Виклики", "challenges"],
  [Users, "Community", "Спільнота", "community"],
  [Clapperboard, "My dubs", "Мої озвучення", "dubs"],
  [Bookmark, "Saved", "Збережене", "saved"],
  [Mic2, "My templates", "Мої шаблони", "templates"],
];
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
  return (
    <SidebarProvider>
      <Workspace />
    </SidebarProvider>
  );
}

function Workspace() {
  const { setOpenMobile } = useSidebar();
  const editorGuard = useRef<((proceed: () => void) => void) | null>(null);
  const postRequest = useRef(0);
  const loadRequest = useRef(0);
  const [day] = useState(() => Math.floor(Date.now() / 86400000));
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
    [sort, setSort] = useState("recommended"),
    [advanced, setAdvanced] = useState(false),
    [selectedSource, setSelected] = useState<Scene | null>(null),
    [editing, setEditing] = useState<Scene | null>(null),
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
    [picker, setPicker] = useState(false),
    [feedBusy, setFeedBusy] = useState(false),
    [feedError, setFeedError] = useState(""),
    [feedVersion, setFeedVersion] = useState(0),
    [submitting, setSubmitting] = useState(false);
  const focused = view === "editor" || view === "room";
  const authenticatedView = ["saved", "dubs", "templates"].includes(view);
  const filterCount = [length, players, difficulty].filter(
    (v) => v !== "any",
  ).length;
  const hasFilters = !!filterCount || !!search || genre !== "All scenes";
  const selected = selectedSource && sceneText(selectedSource);
  const searchRef = useRef<HTMLInputElement>(null);
  const notify = useCallback(
    (e: unknown) => {
      toast.error(
        e instanceof Error
          ? message(e.message)
          : t(
              "Something went wrong. Try again.",
              "Щось пішло не так. Спробуй ще раз.",
            ),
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
  const load = useCallback(async () => {
    const request = ++loadRequest.current;
    try {
      const data = await api<Bootstrap>("bootstrap");
      if (request !== loadRequest.current) return;
      setScenes(data.scenes);
      setUser(data.user);
      setSaved(data.saved);
      setDrafts(data.sessions);
      setAi(data.ai);
      setError("");
      return data;
    } catch (e) {
      if (request === loadRequest.current) setError((e as Error).message);
    } finally {
      if (request === loadRequest.current) setLoading(false);
    }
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
    if (dest.room) {
      setRoom({ id: dest.room, invite: dest.invite });
      setView("room");
    } else if (dest.view && nav.some(([, , , key]) => key === dest.view)) {
      setView(dest.view);
    }
    void load().then(async (data) => {
      if (!data || !live || dest.room) return;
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
          if (
            live &&
            readDestination(window.location.search).scene === dest.scene
          )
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

  useEffect(() => {
    if (view !== "community" && (view !== "dubs" || !user)) return;
    let live = true;
    setFeedBusy(true);
    setFeedError("");
    setPosts([]);
    void api<Post[]>(view === "dubs" ? "feed?mine=1" : "feed")
      .then((items) => {
        if (live) setPosts(items);
      })
      .catch((e: Error) => {
        if (live) setFeedError(e.message);
      })
      .finally(() => {
        if (live) setFeedBusy(false);
      });
    return () => {
      live = false;
    };
  }, [view, user?.id, feedVersion]);

  function clearFilters() {
    setSearch("");
    setGenre("All scenes");
    setPlayers("any");
    setDifficulty("any");
    setLength("any");
  }
  function navigate(next: string, bypass = false) {
    if (!bypass && editorGuard.current) {
      editorGuard.current(() => navigate(next, true));
      return;
    }
    postRequest.current++;
    setOpenMobile(false);
    setView(next);
    setRoom(null);
    setSelected(null);
    setPost(null);
    setEditing(null);
    setAdvanced(false);
    clearFilters();
    setSort("recommended");
    window.history.replaceState({}, "", pagePath(next));
    if (["workshop", "dubs", "templates", "saved"].includes(next)) void load();
    window.scrollTo(0, 0);
  }
  function openScene(s: Scene) {
    setPicker(false);
    setOpenMobile(false);
    setSelected(s);
    window.history.replaceState({}, "", `/?scene=${encodeURIComponent(s.id)}`);
  }
  function chooseGroupScene() {
    setOpenMobile(false);
    setPicker(true);
  }
  async function createSession(
    s: Scene,
    solo: boolean,
    mode = "studio",
    postId?: string,
  ) {
    if (
      busy ||
      !requireUser(
        postId
          ? `/?dub=${postId}`
          : view === "challenges"
            ? pagePath(view)
            : `/?scene=${s.id}`,
      )
    )
      return;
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
      setOpenMobile(false);
      setEditing(null);
      window.scrollTo(0, 0);
      setRoom({ id: result.id });
      setView("room");
      window.history.replaceState(
        {},
        "",
        `/?room=${encodeURIComponent(result.id)}`,
      );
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
        next
          ? [...v.filter((id) => id !== s.id), s.id]
          : v.filter((id) => id !== s.id),
      );
      if (next && !scenes.some((scene) => scene.id === s.id)) void load();
      toast.success(
        next
          ? t("Scene saved", "Сцену збережено")
          : t(
              "Scene removed from saved scenes",
              "Сцену прибрано зі збереженого",
            ),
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
    if (
      starter &&
      [starter.title, starterScene(starter, "uk").title].includes(d.title)
    )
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
    if (
      focused ||
      upload ||
      selected ||
      post ||
      joinOpen ||
      profileOpen ||
      picker ||
      report
    )
      return;
    const context = (document as Document & { modelContext?: ModelContext })
      .modelContext;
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
        if (
          typeof input?.sceneId !== "string" ||
          Object.keys(input).length !== 1
        )
          throw new Error(
            t("sceneId is required.", "Потрібно вказати sceneId."),
          );
        const scene = scenes.find((s) => s.id === input.sceneId);
        if (!scene)
          throw new Error(t("Scene not found.", "Сцену не знайдено."));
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
    picker,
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
        (length === "any" || s.duration <= Number(length)) &&
        matchesSearch(s, search),
    )
    .sort((a, b) =>
      sort === "short"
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
  const featured = initialScenes[0];
  const recent =
    drafts.find((d) => d.phase === "studio" && d.approved > 0) ??
    drafts.find((d) => d.phase === "studio" || d.phase === "lobby");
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
    return (
      <article className="scene-card" key={s.id}>
        <div className="scene-image">
          <img
            src={s.image || "/favicon.svg"}
            alt=""
            loading="lazy"
            onError={(event) => {
              event.currentTarget.src = "/favicon.svg";
            }}
          />
          <span className="scene-genre">{label(s.genre)}</span>
          <button
            className={`save-button ${saved.includes(s.id) ? "is-saved" : ""}`}
            aria-label={`${saved.includes(s.id) ? t("Remove from saved scenes", "Прибрати зі збереженого") : t("Save", "Зберегти")} ${s.title}`}
            aria-pressed={saved.includes(s.id)}
            onClick={() => saveScene(s)}
          >
            <Bookmark
              size={17}
              fill={saved.includes(s.id) ? "currentColor" : "none"}
            />
          </button>
          <button
            className="scene-play"
            aria-label={t(`Open ${s.title}`, `Відкрити ${s.title}`)}
            onClick={() => openScene(source)}
          >
            <span>
              <Play size={20} fill="currentColor" />
            </span>
          </button>
          <span className="duration">{time(s.duration)}</span>
        </div>
        <div className="scene-info">
          <div className="scene-meta">
            <span>
              <Users size={14} /> {s.characters.length}{" "}
              {countNoun(s.characters.length, "character")}
            </span>
            <span
              className={`difficulty ${s.difficulty === "Easy" ? "easy" : s.difficulty === "Hard" ? "hard" : ""}`}
            >
              {label(s.difficulty)}
            </span>
          </div>
          <h3>
            <button onClick={() => openScene(source)}>{s.title}</button>
          </h3>
          <div className="scene-bottom">
            <span>
              {s.owner
                ? s.author
                : s.id.startsWith("bunny")
                  ? "Big Buck Bunny"
                  : s.id.startsWith("sintel")
                    ? "Sintel"
                    : "Tears of Steel"}
            </span>
            <button
              aria-label={t(`Dub ${s.title}`, `Озвучити ${s.title}`)}
              onClick={() => openScene(source)}
            >
              <Mic2 size={15} /> {t("Dub", "Озвучити")}
            </button>
          </div>
        </div>
      </article>
    );
  }
  return (
    <>
      <Toaster theme="dark" position="bottom-center" richColors />
      {view !== "room" && (
        <Sidebar className="brand-sidebar">
          <SidebarHeader>
            <button className="brand" onClick={() => navigate("workshop")}>
              <span className="brand-mark">
                <AudioLines size={25} />
              </span>
              dubroom<span className="brand-dot">.</span>
            </button>
          </SidebarHeader>
          <SidebarContent>
            {[nav.slice(0, 3), nav.slice(3)].map((items, i) => (
              <SidebarGroup key={i}>
                <SidebarGroupLabel>
                  {i
                    ? t("LIBRARY", "БІБЛІОТЕКА")
                    : t("YOUR CREATIVE SPACE", "ТВІЙ ТВОРЧИЙ ПРОСТІР")}
                </SidebarGroupLabel>
                <SidebarMenu>
                  {items.map(([Icon, en, uk, key]) => (
                    <SidebarMenuItem key={key}>
                      <SidebarMenuButton
                        aria-current={view === key ? "page" : undefined}
                        isActive={view === key}
                        onClick={() => navigate(key)}
                      >
                        <Icon />
                        <span>{t(en, uk)}</span>
                        {key === "saved" && saved.length > 0 && (
                          <small className="nav-count">{saved.length}</small>
                        )}
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroup>
            ))}
            {view !== "editor" && (
              <div className="sidebar-note">
                <Button variant="secondary" onClick={chooseGroupScene}>
                  <Users /> {t("Create a room", "Створити кімнату")}
                </Button>
                <button
                  className="sidebar-join"
                  onClick={() => {
                    setOpenMobile(false);
                    setJoinOpen(true);
                  }}
                >
                  <Link2 size={16} />{" "}
                  {t("Join with a link", "Ввести запрошення")}
                </button>
              </div>
            )}
          </SidebarContent>
          <SidebarFooter>
            <label className="mx-3 flex items-center gap-2 text-sm text-sidebar-foreground">
              <Languages size={16} aria-hidden="true" />
              <span>{t("Language", "Мова")}</span>
              <select
                aria-label={t("Interface language", "Мова інтерфейсу")}
                value={locale}
                onChange={(e) =>
                  setLocale(e.target.value === "uk" ? "uk" : "en")
                }
                className="ml-auto rounded-md border border-sidebar-border bg-sidebar px-2 py-1.5"
              >
                <option value="en" lang="en">
                  English
                </option>
                <option value="uk" lang="uk">
                  Українська
                </option>
              </select>
            </label>
            <button
              className="profile-link"
              onClick={() => {
                setOpenMobile(false);
                if (requireUser()) {
                  setProfileName(user!.name);
                  setProfileOpen(true);
                }
              }}
            >
              <span className="avatar">
                {user?.name.slice(0, 1).toUpperCase() || "D"}
              </span>
              <div>
                <b>{user?.name || t("Your space", "Твій простір")}</b>
                <small>
                  {user
                    ? t("My profile", "Мій профіль")
                    : t("Sign in to save", "Увійти та зберігати")}
                </small>
              </div>
              <Settings2 size={15} />
            </button>
          </SidebarFooter>
        </Sidebar>
      )}
      <div
        className={`app-main${focused ? " studio-view" : ""}`}
        data-view={view}
      >
        <header className="topbar">
          {view !== "room" && (
            <SidebarTrigger
              className="mobile-trigger"
              aria-label={t("Open menu", "Відкрити меню")}
            />
          )}
          {focused ? (
            <>
              <div className="brand studio-brand">
                <span className="brand-mark">
                  <AudioLines size={22} />
                </span>
                dubroom<span className="brand-dot">.</span>
              </div>
              <span className="studio-context">
                {view === "room"
                  ? t("Recording studio", "Студія дубляжу")
                  : t("Scene editor", "Редактор сцени")}
              </span>
              <button
                className="locale-switch"
                onClick={() => setLocale(locale === "en" ? "uk" : "en")}
              >
                <Languages size={17} />
                {locale === "en" ? "Українська" : "English"}
              </button>
            </>
          ) : (
            <>
              <div className="search-box">
                <Search size={18} />
                <Input
                  ref={searchRef}
                  aria-label={t("Search scenes", "Пошук сцен")}
                  placeholder={t("Search", "Пошук")}
                  value={search}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setSearch("");
                  }}
                  onChange={(e) => {
                    if (!["workshop", "saved", "templates"].includes(view))
                      navigate("workshop");
                    setSearch(e.target.value);
                  }}
                />
                {search ? (
                  <button
                    aria-label={t("Clear search", "Очистити пошук")}
                    onClick={() => {
                      setSearch("");
                      searchRef.current?.focus();
                    }}
                  >
                    <X size={17} />
                  </button>
                ) : (
                  <kbd>/</kbd>
                )}
              </div>
              {user ? (
                <button className="join-top" onClick={() => setJoinOpen(true)}>
                  <Link2 size={17} />
                  {t("Join a room", "Приєднатися")}
                </button>
              ) : (
                <Button
                  variant="ghost"
                  className="signin-button"
                  onClick={() => signIn()}
                  disabled={loading}
                >
                  <LogIn />
                  {t("Sign in", "Увійти")}
                </Button>
              )}
              <Button
                className="upload-clip"
                onClick={openUploader}
                disabled={loading}
              >
                <Plus />
                {t("Upload a clip", "Завантажити кліп")}
              </Button>
            </>
          )}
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
                onRematch={(s) => createSession(s, false)}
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
              key={editing.id || editing.video}
              initial={editing}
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
              {view !== "workshop" && (
                <div className="page-heading">
                  <div className="eyebrow">{t("LIBRARY", "БІБЛІОТЕКА")}</div>
                  <h1>
                    {view === "saved"
                      ? t("Saved scenes", "Збережені сцени")
                      : t("My templates", "Мої шаблони")}
                    <span>.</span>
                  </h1>
                </div>
              )}
              {view === "workshop" && !search && (
                <div className="feature-grid">
                  <div className="featured-scene">
                    <div className="featured-shade" />
                    <div className="featured-content">
                      <div className="pill lime">
                        <Sparkles size={14} />
                        {t("DUBROOM SPOTLIGHT", "ВИБІР DUBROOM")}
                      </div>
                      <h1>
                        {t("Your scene.", "Твоя сцена.")}
                        <br />
                        <em>{t("Your voice.", "Твій голос.")}</em>
                      </h1>
                      <p>
                        {t(
                          "Give Sintel and her dragon a new voice, solo or with friends.",
                          "Озвуч пригоду Сінтел і дракона самостійно або з друзями.",
                        )}
                      </p>
                      <div className="featured-actions">
                        <Button
                          className="white-button"
                          onClick={() => openScene(featured)}
                        >
                          <Play fill="currentColor" />{" "}
                          {t("Preview scene", "Переглянути сцену")}
                        </Button>
                        <span>
                          {time(featured.duration)} <i /> <Users size={15} />{" "}
                          {featured.characters.length}
                        </span>
                      </div>
                    </div>
                    <span className="film-credit">
                      Sintel · © Blender Foundation
                    </span>
                  </div>
                  <div className={`party-card${recent ? " has-draft" : ""}`}>
                    <span className="party-label">
                      {recent ? <Headphones size={17} /> : <Mic2 size={17} />}
                      {recent
                        ? t("PICK UP WHERE YOU LEFT OFF", "ПРОДОВЖИТИ ЗАПИС")
                        : t("QUICK WARM-UP", "РОЗМИНКА")}
                    </span>
                    <div className="wave-art" aria-hidden="true">
                      {[
                        5, 12, 8, 24, 16, 36, 21, 42, 19, 12, 23, 9, 16, 32, 55,
                        26, 70, 44, 82, 57, 38, 53, 24, 15, 32, 21, 10, 19, 38,
                        53, 26, 60, 31, 20, 10, 23, 14, 9, 5,
                      ].map((h, i) => (
                        <i key={i} style={{ height: h + "%" }} />
                      ))}
                    </div>
                    <h2>
                      {recent
                        ? draftTitle(recent)
                        : t("Monday morning", "Ранок понеділка")}
                    </h2>
                    <p>
                      {recent
                        ? `${recent.approved}/${recent.total} ${t("lines approved", "реплік підтверджено")}`
                        : t(
                            "20 seconds, four lines and one sleepy rabbit. Try it without a mic.",
                            "20 секунд, 4 репліки й один сонний кролик. Спробуй без мікрофона.",
                          )}
                    </p>
                    <Button
                      className="warmup-button"
                      variant="secondary"
                      onClick={() =>
                        recent ? resume(recent) : openScene(initialScenes[4])
                      }
                    >
                      <AudioLines />
                      {recent
                        ? t("Resume session", "Повернутися до студії")
                        : t("Try a rehearsal", "Репетирувати")}
                    </Button>
                  </div>
                </div>
              )}
              <section
                className={`catalog ${view !== "workshop" ? "space-top" : ""}`}
              >
                <div className="section-heading">
                  <div>
                    <h2>
                      {search
                        ? t("Search results", "Результати пошуку")
                        : view === "workshop"
                          ? t("Find your role", "Знайди свою роль")
                          : view === "saved"
                            ? t("Your collection", "Твоя добірка")
                            : t("Your scenes", "Підготовлені сцени")}{" "}
                      <span className="count">
                        {filtered.length} {countNoun(filtered.length, "scene")}
                      </span>
                    </h2>
                    {view === "workshop" && (
                      <p>
                        {t(
                          "The scripts are ready. Just hit record.",
                          "Готові сценарії. Жодного монтажу. Просто натисни запис.",
                        )}
                      </p>
                    )}
                  </div>
                  <Button
                    variant={filterCount ? "secondary" : "ghost"}
                    aria-expanded={advanced}
                    onClick={() => setAdvanced(!advanced)}
                  >
                    <SlidersHorizontal />
                    {t("Filters", "Фільтри")} {filterCount || ""}
                  </Button>
                </div>
                <div className="filter-row">
                  {[
                    "All scenes",
                    ...new Set(scenes.map((s) => s.genre).filter(Boolean)),
                  ].map((g) => (
                    <Button
                      key={g}
                      aria-pressed={g === genre}
                      onClick={() => setGenre(g)}
                      variant={g === genre ? "secondary" : "ghost"}
                      className={g === genre ? "filter-active" : ""}
                    >
                      {label(g)}
                    </Button>
                  ))}
                  <SelectField
                    label={t("Sort scenes", "Сортування сцен")}
                    value={sort}
                    onChange={setSort}
                    options={[
                      {
                        value: "recommended",
                        label: t("DubRoom picks", "Добірка DubRoom"),
                      },
                      {
                        value: "short",
                        label: t("Shortest first", "Спочатку короткі"),
                      },
                      {
                        value: "characters",
                        label: t("Most characters", "Більше персонажів"),
                      },
                    ]}
                  />
                </div>
                {advanced && (
                  <div className="advanced-filters">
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
                      ]}
                    />
                    <Button variant="ghost" onClick={clearFilters}>
                      {t("Reset", "Скинути")}
                    </Button>
                  </div>
                )}
                <div className="scene-grid">{filtered.map(sceneCard)}</div>
                {!filtered.length && hasFilters ? (
                  <Empty
                    title={t("No matching scenes", "Немає збігів")}
                    action={
                      <Button onClick={clearFilters}>
                        {t(
                          "Clear search and filters",
                          "Скинути пошук і фільтри",
                        )}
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
                            ? t(
                                "Your first scene goes here",
                                "Тут буде твоя перша сцена",
                              )
                            : t("No matching scenes", "Такої сцени ще немає")
                      }
                      action={
                        <Button
                          onClick={() =>
                            view === "templates"
                              ? openUploader()
                              : navigate("workshop")
                          }
                        >
                          {view === "templates"
                            ? t("Upload a clip", "Завантажити кліп")
                            : t("Open the workshop", "Відкрити Workshop")}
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
          ) : view === "challenges" ? (
            <>
              <div className="page-heading">
                <div className="eyebrow">{t("CHALLENGES", "ВИКЛИКИ")}</div>
                <h1>
                  {t("Try a different role", "Спробуй іншу роль")}
                  <span>.</span>
                </h1>
                <p>
                  {t(
                    "A few small rules can change the whole scene.",
                    "Маленькі правила, які змінюють усе.",
                  )}
                </p>
              </div>
              <div className="challenge-grid">
                {[
                  {
                    title: t("Scene of the day", "Сцена дня"),
                    tag: t("DAILY CHALLENGE", "ЩОДЕННИЙ ВИКЛИК"),
                    text: t(
                      "One scene, countless interpretations. What will yours sound like?",
                      "Одна сцена. Безліч інтерпретацій. Якою буде твоя?",
                    ),
                    scene: initialScenes[day % initialScenes.length],
                    mode: "studio",
                    solo: true,
                  },
                  {
                    title: t("Off script", "Без сценарію"),
                    tag: t("IMPROV", "ІМПРОВІЗАЦІЯ"),
                    text: t(
                      "Set the script aside. Make up the dialogue as you record.",
                      "Забудь підготовлений текст. Вигадай діалог просто під час запису.",
                    ),
                    scene: initialScenes[2],
                    mode: "improv",
                    solo: false,
                  },
                  {
                    title: t("One voice, every role", "Один голос — усі ролі"),
                    tag: t("SOLO CHALLENGE", "СОЛЬНИЙ ВИКЛИК"),
                    text: t(
                      "Four characters, one actor. Will your friends recognize your voice?",
                      "Чотири персонажі. Один актор. Чи впізнають друзі твій голос?",
                    ),
                    scene: initialScenes[5],
                    mode: "studio",
                    solo: true,
                  },
                  {
                    title: t("One take", "З першого дубля"),
                    tag: t("LIVE DUB", "ДУБЛЯЖ НАЖИВО"),
                    text: t(
                      "Record together in a single pass. Your next line is coming up.",
                      "Спільний прохід без пауз. Наступна репліка вже на підході.",
                    ),
                    scene: initialScenes[1],
                    mode: "live",
                    solo: false,
                  },
                ].map((c) => (
                  <article
                    className="challenge-card"
                    key={c.title}
                    style={{
                      backgroundImage: `linear-gradient(0deg,#15111cf5,#15111c25),url(${c.scene.image})`,
                    }}
                  >
                    <span className="pill">{c.tag}</span>
                    <div>
                      <h2>{c.title}</h2>
                      <p>{c.text}</p>
                      <Button
                        onClick={() => createSession(c.scene, c.solo, c.mode)}
                        disabled={busy}
                      >
                        {t("Take the challenge", "Прийняти виклик")}
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          ) : view === "dubs" ? (
            <>
              <div className="page-heading">
                <div className="eyebrow">
                  {t("YOUR WORK", "ТВОЯ ТВОРЧІСТЬ")}
                </div>
                <h1>
                  {t(
                    "Every voice has a story",
                    "Кожному голосу — своя історія",
                  )}
                  <span>.</span>
                </h1>
                <p>
                  {t(
                    "Pick up a recording or revisit a finished dub.",
                    "Продовжуй запис або повернись до готових озвучень.",
                  )}
                </p>
              </div>
              <div className="profile-stats">
                <div>
                  <strong>{drafts.length}</strong>
                  <span>{t("Sessions", "Сесій")}</span>
                </div>
                <div>
                  <strong>
                    {drafts.filter((d) => d.phase === "premiere").length}
                  </strong>
                  <span>{t("Finished videos", "Готових відео")}</span>
                </div>
                <div>
                  <strong>{drafts.reduce((n, d) => n + d.approved, 0)}</strong>
                  <span>{t("Approved lines", "Підтверджених реплік")}</span>
                </div>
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
                      <button
                        className="draft-card"
                        key={d.id}
                        onClick={() => resume(d)}
                      >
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
                            {d.approved}/{d.total} {countNoun(d.total, "line")}{" "}
                            ·{" "}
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
                      title={t(
                        "Ready for your first take?",
                        "Твій перший дубль попереду",
                      )}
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
                    {posts.filter((p) => p.user_id === user?.id).map(postCard)}
                  </div>
                  {!feedsStatus &&
                    !posts.some((p) => p.user_id === user?.id) && (
                      <Empty
                        title={t(
                          "No saved dubs yet",
                          "Ще немає збережених робіт",
                        )}
                      >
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
                <div className="eyebrow">{t("COMMUNITY", "СПІЛЬНОТА")}</div>
                <h1>
                  {t(
                    "One scene. A thousand possibilities",
                    "Одна сцена. Тисячі можливостей",
                  )}
                  <span>.</span>
                </h1>
                <p>
                  {t(
                    "Listen to other people's takes and create your own.",
                    "Надихайся чужими версіями — і створюй свою.",
                  )}
                </p>
              </div>
              {feedsStatus}
              <div className="community-grid scene-grid">
                {posts.filter((p) => p.visibility === "public").map(postCard)}
              </div>
              {!feedsStatus &&
                !posts.some((p) => p.visibility === "public") && (
                  <Empty
                    title={t(
                      "Yours could be the first voice here",
                      "Перший голос може бути твоїм",
                    )}
                    action={
                      <Button onClick={() => navigate("workshop")}>
                        {t("Create the first dub", "Створити першу озвучку")}
                      </Button>
                    }
                  >
                    {t(
                      "Publish a finished dub after the premiere so others can make their own version of the scene.",
                      "Опублікуй готовий дубль після прем’єри. Інші зможуть зробити власну версію цієї сцени.",
                    )}
                  </Empty>
                )}
            </>
          ) : null}
          {!focused && (
            <footer className="page-footer">
              <span>
                <AudioLines size={16} />
                {t(
                  "Made for voices that want to be heard.",
                  "Створено для голосів, що хочуть бути почутими.",
                )}
              </span>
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
      <Dialog open={picker} onOpenChange={setPicker}>
        <DialogContent className="group-picker">
          <DialogHeader>
            <DialogTitle>
              {t("Choose a room scene", "Сцена для кімнати")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "Choose a script and select “With friends”. Invite your cast from the room.",
                "Вибери сценарій і натисни «З друзями». Запрошення з’явиться в кімнаті.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="picker-scenes">
            {scenes.map(sceneText).map((scene) => (
              <button key={scene.id} onClick={() => openScene(scene)}>
                <img alt="" src={scene.image || "/favicon.svg"} />
                <span>
                  {scene.title}
                  <small>
                    {time(scene.duration)} · {scene.characters.length}{" "}
                    {countNoun(scene.characters.length, "character")}
                  </small>
                </span>
                <Play size={16} />
              </button>
            ))}
          </div>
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
                  {selected.lines.length}{" "}
                  {countNoun(selected.lines.length, "line")}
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
                        setEditing(selected);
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
                    if (requireUser())
                      setReport({ id: selected.id, reason: "" });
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
        onUploaded={(s) => {
          setUpload(false);
          window.history.replaceState({}, "", "/");
          window.scrollTo(0, 0);
          setEditing(s);
          setView("editor");
          setRoom(null);
        }}
      />
      <Dialog open={profileOpen} onOpenChange={setProfileOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t("Your voice has a name", "Твій голос має ім’я")}
            </DialogTitle>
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
            <DialogTitle>
              {t("Have a room invitation?", "Тебе вже чекають?")}
            </DialogTitle>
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
                  onClick={() =>
                    createSession(post.snapshot, true, "studio", post.id)
                  }
                >
                  <Mic2 />
                  {t("Make your own version", "Створити свою версію")}
                </Button>
                {post.visibility !== "private" && (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      share(`${window.location.origin}/?dub=${post.id}`)
                    }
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
                  <Heart fill={post.liked ? "currentColor" : "none"} />{" "}
                  {post.likes}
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
                          x.id === post.id
                            ? { ...x, visibility: "private" }
                            : x,
                        ),
                      );
                      toast.success(
                        t(
                          "This dub is now private",
                          "Озвучення тепер приватне",
                        ),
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
            <DialogTitle>
              {t("Report a problem", "Повідомити про проблему")}
            </DialogTitle>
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
