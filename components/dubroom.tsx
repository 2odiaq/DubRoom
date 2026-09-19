"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Mic2,
  Search,
  Plus,
  Compass,
  Bookmark,
  Clapperboard,
  Users,
  Trophy,
  ArrowUpRight,
  Play,
  ChevronRight,
  Sparkles,
  AudioLines,
  ArrowLeft,
  Heart,
  Share2,
  Flag,
  Pencil,
  Check,
  LogIn,
  Settings2,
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
import { api } from "@/lib/api-client";
import { Room } from "./room";
import { TemplateEditor, UploadScene } from "./template-editor";
import { Busy, Empty, SceneVideo, SelectField } from "./shared";
import type { Scene, User } from "@/lib/types";
const nav: [LucideIcon, string, string][] = [
  [Compass, "Workshop", "workshop"],
  [Trophy, "Виклики", "challenges"],
  [Users, "Спільнота", "community"],
  [Clapperboard, "Мої озвучення", "dubs"],
  [Bookmark, "Збережене", "saved"],
  [Mic2, "Мої шаблони", "templates"],
];
type Draft = {
  id: string;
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
export default function DubRoom() {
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
    [genre, setGenre] = useState("Усі сцени"),
    [players, setPlayers] = useState("any"),
    [difficulty, setDifficulty] = useState("any"),
    [length, setLength] = useState("any"),
    [sort, setSort] = useState("recommended"),
    [advanced, setAdvanced] = useState(false),
    [selected, setSelected] = useState<Scene | null>(null),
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
    [joinOpen, setJoinOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null),
    stateRef = useRef({ scenes, view });
  stateRef.current = { scenes, view };
  const notify = (e: unknown) =>
    toast.error(
      e instanceof Error ? e.message : "Щось пішло не так. Спробуй ще раз.",
    );
  const signIn = () => {
    window.location.href = `/signin-with-chatgpt?return_to=${encodeURIComponent(window.location.pathname + window.location.search)}`;
  };
  const requireUser = () => {
    if (user) return true;
    signIn();
    return false;
  };
  const load = useCallback(async () => {
    try {
      const data = await api("bootstrap");
      setScenes(data.scenes);
      setUser(data.user);
      setSaved(data.saved);
      setDrafts(data.sessions);
      setAi(data.ai);
      setError("");
      return data;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  const showPost = useCallback(async (id: string) => {
    try {
      setPost(await api(`posts/${id}`));
      setComment("");
    } catch (e) {
      notify(e);
    }
  }, []);
  useEffect(() => {
    void load();
    const params = new URLSearchParams(window.location.search);
    if (params.has("room")) {
      setRoom({
        id: params.get("room")!,
        invite: params.get("invite") || undefined,
      });
      setView("room");
    }
    if (params.has("dub")) void showPost(params.get("dub")!);
    const hotkey = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        !["INPUT", "TEXTAREA"].includes((e.target as HTMLElement)?.tagName)
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", hotkey);
    return () => window.removeEventListener("keydown", hotkey);
  }, [load, showPost]);
  useEffect(() => {
    if (view === "community" || view === "dubs")
      void api<Post[]>("feed").then(setPosts).catch(notify);
  }, [view]);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const id = p.get("scene");
    if (id && !selected && !room) {
      const s = scenes.find((s) => s.id === id);
      if (s) setSelected(s);
    }
  }, [scenes]);
  function navigate(next: string) {
    setView(next);
    setRoom(null);
    setEditing(null);
    setSearch("");
    setGenre("Усі сцени");
    setPlayers("any");
    setDifficulty("any");
    setLength("any");
    window.history.replaceState({}, "", "/");
    if (next === "dubs" || next === "templates" || next === "saved")
      void load();
    window.scrollTo({ top: 0, behavior: "smooth" });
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
    if (!requireUser()) return;
    setBusy(true);
    try {
      const result = await api("sessions", {
        templateId: s.id,
        solo,
        mode,
        postId,
      });
      setSelected(null);
      setEditing(null);
      setRoom({ id: result.id, invite: result.invite });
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
    if (!requireUser()) return;
    const next = !saved.includes(s.id);
    try {
      await api("saved", { id: s.id, saved: next });
      setSaved((v) =>
        next
          ? [...v.filter((id) => id !== s.id), s.id]
          : v.filter((id) => id !== s.id),
      );
      toast.success(next ? "Сцену збережено" : "Сцену прибрано зі збереженого");
    } catch (e) {
      notify(e);
    }
  }
  async function share(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Посилання скопійовано");
    } catch {
      toast.info(url, { duration: 10000 });
    }
  }
  function resume(d: Draft) {
    setRoom({ id: d.id });
    setView("room");
    window.history.replaceState({}, "", `/?room=${d.id}`);
  }
  useEffect(() => {
    const context = (document as any).modelContext;
    if (!context?.registerTool) return;
    const controller = new AbortController();
    const register = (tool: any) =>
      Promise.resolve(
        context.registerTool(tool, { signal: controller.signal }),
      ).catch(() => {});
    void register({
      name: "dubroom_search_scenes",
      title: "Search DubRoom scenes",
      description:
        "Search accessible Workshop scenes by title, character, genre or tag. Updates the visible catalog filter.",
      inputSchema: {
        type: "object",
        properties: { query: { type: "string", maxLength: 100 } },
        required: ["query"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      execute(input: any) {
        if (
          !input ||
          typeof input.query !== "string" ||
          input.query.length > 100
        )
          throw new Error("query must be a string of at most 100 characters");
        setView("workshop");
        setRoom(null);
        setSearch(input.query);
        return stateRef.current.scenes
          .filter((s) =>
            `${s.title} ${s.genre} ${s.characters.map((c) => c.name)} ${s.tags}`
              .toLowerCase()
              .includes(input.query.toLowerCase()),
          )
          .map((s) => ({
            id: s.id,
            title: s.title,
            duration: s.duration,
            characters: s.characters.length,
          }));
      },
    });
    void register({
      name: "dubroom_open_scene",
      title: "Open scene preview",
      description:
        "Open the accessible scene preview. Does not create a room or activate the microphone.",
      inputSchema: {
        type: "object",
        properties: { sceneId: { type: "string" } },
        required: ["sceneId"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      execute(input: any) {
        if (typeof input?.sceneId !== "string")
          throw new Error("sceneId is required");
        const scene = stateRef.current.scenes.find(
          (s) => s.id === input.sceneId,
        );
        if (!scene) throw new Error("Scene not found");
        openScene(scene);
        return { id: scene.id, title: scene.title, opened: true };
      },
    });
    return () => controller.abort();
  }, []);
  const filtered = scenes
    .filter(
      (s) =>
        (view !== "saved" || saved.includes(s.id)) &&
        (view !== "templates" || s.owner === user?.id) &&
        (genre === "Усі сцени" || s.genre === genre) &&
        (players === "any" ||
          (players === "group"
            ? s.characters.length >= 3
            : s.characters.length === Number(players))) &&
        (difficulty === "any" || s.difficulty === difficulty) &&
        (length === "any" || s.duration <= Number(length)) &&
        `${s.title} ${s.tags.join(" ")} ${s.author} ${s.language} ${s.characters.map((c) => c.name)}`
          .toLowerCase()
          .includes(search.toLowerCase()),
    )
    .sort((a, b) =>
      sort === "short"
        ? a.duration - b.duration
        : sort === "characters"
          ? b.characters.length - a.characters.length
          : 0,
    );
  const daily = initialScenes[0];
  const sceneCard = (s: Scene) => (
    <article className="scene-card" key={s.id}>
      <div className="scene-image">
        <img src={s.image || "/favicon.svg"} alt={s.title} loading="lazy" />
        <span className="scene-genre">{s.genre}</span>
        <button
          className={`save-button ${saved.includes(s.id) ? "is-saved" : ""}`}
          aria-label={`${saved.includes(s.id) ? "Прибрати зі збереженого" : "Зберегти"} ${s.title}`}
          onClick={() => saveScene(s)}
        >
          <Bookmark
            size={17}
            fill={saved.includes(s.id) ? "currentColor" : "none"}
          />
        </button>
        <button
          className="scene-play"
          aria-label={`Відкрити ${s.title}`}
          onClick={() => openScene(s)}
        >
          <Play size={21} fill="currentColor" />
        </button>
        <span className="duration">{time(s.duration)}</span>
      </div>
      <div className="scene-info">
        <div className="scene-meta">
          <span>
            {s.characters.length}{" "}
            {s.characters.length === 1 ? "персонаж" : "персонажі"}
          </span>
          <span
            className={`difficulty ${s.difficulty === "Легка" ? "easy" : s.difficulty === "Складна" ? "hard" : ""}`}
          >
            {s.difficulty}
          </span>
        </div>
        <h3>
          <button onClick={() => openScene(s)}>{s.title}</button>
        </h3>
        <div className="scene-bottom">
          <span>{s.owner ? s.author : "Blender × твоя уява"}</span>
          <button
            aria-label={`Озвучити ${s.title}`}
            onClick={() => openScene(s)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
    </article>
  );
  return (
    <SidebarProvider>
      <Toaster theme="dark" position="bottom-center" richColors />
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
                {i ? "БІБЛІОТЕКА" : "ТВІЙ ТВОРЧИЙ ПРОСТІР"}
              </SidebarGroupLabel>
              <SidebarMenu>
                {items.map(([Icon, label, key]) => (
                  <SidebarMenuItem key={key}>
                    <SidebarMenuButton
                      isActive={view === key}
                      onClick={() => navigate(key)}
                    >
                      <Icon />
                      <span>{label}</span>
                      {key === "saved" && saved.length > 0 && (
                        <small className="nav-count">{saved.length}</small>
                      )}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ))}
          <div className="sidebar-note">
            <Mic2 className="note-icon" />
            <h3>Разом звучить краще</h3>
            <p>Одна сцена, твої друзі й зовсім нова історія.</p>
            <Button variant="secondary" onClick={() => openScene(daily)}>
              Створити кімнату <Plus />
            </Button>
            <button className="sidebar-join" onClick={() => setJoinOpen(true)}>
              Приєднатися за посиланням
            </button>
          </div>
        </SidebarContent>
        <SidebarFooter>
          <button
            className="profile-link"
            onClick={() => {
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
              <b>{user?.name || "Твій простір"}</b>
              <small>{user ? "Мій профіль" : "Увійти та зберігати"}</small>
            </div>
            <Settings2 size={15} />
          </button>
        </SidebarFooter>
      </Sidebar>
      <div className="app-main">
        <header className="topbar">
          <SidebarTrigger className="mobile-trigger" />
          <div className="search-box">
            <Search size={18} />
            <Input
              ref={searchRef}
              aria-label="Пошук сцен"
              placeholder="Знайди свою наступну сцену…"
              value={search}
              onChange={(e) => {
                if (!["workshop", "saved", "templates"].includes(view))
                  navigate("workshop");
                setSearch(e.target.value);
              }}
            />
            <kbd>/</kbd>
          </div>
          {user ? (
            <span className="topbar-note">Твій голос змінює все</span>
          ) : (
            <Button variant="ghost" className="signin-button" onClick={signIn}>
              <LogIn />
              Увійти
            </Button>
          )}
          <Button
            onClick={() => {
              if (requireUser()) setUpload(true);
            }}
          >
            <Plus />
            Завантажити кліп
          </Button>
        </header>
        <main className="workspace">
          {error && (
            <div className="inline-error" role="alert">
              {error}
              <Button variant="ghost" onClick={() => load()}>
                Повторити
              </Button>
            </div>
          )}
          {view === "room" && room ? (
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
                  void showPost(id);
                  window.history.replaceState({}, "", `/?dub=${id}`);
                }}
              />
            ) : loading ? (
              <Busy />
            ) : (
              <Empty
                title="Твоя роль уже чекає"
                action={
                  <Button onClick={signIn}>
                    <LogIn />
                    Увійти та приєднатися
                  </Button>
                }
              >
                Увійди, щоб відкрити приватну кімнату.
              </Empty>
            )
          ) : view === "editor" && editing ? (
            <TemplateEditor
              key={editing.id || editing.video}
              initial={editing}
              ai={ai}
              onClose={() => navigate("templates")}
              onSaved={(s) => {
                void load();
                setEditing(null);
                setView("templates");
                setSelected(s);
                toast.success(`Сцену збережено · версія ${s.version}`);
              }}
            />
          ) : ["workshop", "saved", "templates"].includes(view) ? (
            <>
              <div className="page-heading">
                <div className="eyebrow">
                  {view === "workshop"
                    ? "WORKSHOP"
                    : view === "saved"
                      ? "ЗБЕРЕЖЕНЕ"
                      : "ТВОЇ ШАБЛОНИ"}
                </div>
                <h1>
                  {view === "workshop"
                    ? "Твоя сцена. Твій голос"
                    : view === "saved"
                      ? "Ці сцени дочекаються тебе"
                      : "Історії, які починаєш ти"}
                  <span>.</span>
                </h1>
                <p>
                  {view === "workshop"
                    ? "Обирай сцену, збирай друзів і створюй свій дубляж."
                    : view === "saved"
                      ? "Твоя добірка для наступного творчого вечора."
                      : "Завантажуй кліпи, готуй сценарії й давай іншим нові ролі."}
                </p>
              </div>
              {view === "workshop" && !search && (
                <div className="feature-grid">
                  <div
                    className="featured-scene"
                    style={{ backgroundImage: `url(${daily.image})` }}
                  >
                    <div className="featured-shade" />
                    <div className="featured-content">
                      <div className="pill lime">
                        <Sparkles size={14} />
                        СЦЕНА ДНЯ
                      </div>
                      <h2>
                        У кожного дракона
                        <br />є своя версія.
                      </h2>
                      <p>Додай цій пригоді трохи свого характеру.</p>
                      <div className="featured-actions">
                        <Button
                          className="white-button"
                          onClick={() => openScene(daily)}
                        >
                          <Mic2 />
                          Озвучити сцену
                        </Button>
                        <span>
                          {time(daily.duration)} <i /> {daily.characters.length}{" "}
                          персонажі
                        </span>
                      </div>
                    </div>
                    <span className="film-credit">
                      SINTEL · BLENDER FOUNDATION
                    </span>
                  </div>
                  <div className="party-card">
                    <span className="pill">
                      <Users size={14} />
                      ДЛЯ ТВОЄЇ КОМПАНІЇ
                    </span>
                    <AudioLines className="party-symbol" size={52} />
                    <h2>
                      Хороша сцена.
                      <br />
                      Непередбачувані друзі.
                    </h2>
                    <p>Запроси компанію та довір ролі випадку.</p>
                    <button
                      className="text-link"
                      onClick={() => createSession(initialScenes[1], false)}
                    >
                      Зібрати друзів <ArrowUpRight size={19} />
                    </button>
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
                        ? "Результати пошуку"
                        : view === "workshop"
                          ? "Знайди свою роль"
                          : view === "saved"
                            ? "Твоя добірка"
                            : "Підготовлені сцени"}{" "}
                      <span className="count">{filtered.length} сцен</span>
                    </h2>
                    {view === "workshop" && (
                      <p>
                        Готові сценарії. Жодного монтажу. Просто натисни запис.
                      </p>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    onClick={() => setAdvanced(!advanced)}
                  >
                    <SlidersHorizontal />
                    Фільтри
                  </Button>
                </div>
                <div className="filter-row">
                  {["Усі сцени", "Комедія", "Фентезі", "Sci-fi", "Пригоди"].map(
                    (g) => (
                      <Button
                        key={g}
                        onClick={() => setGenre(g)}
                        variant={g === genre ? "secondary" : "ghost"}
                        className={g === genre ? "filter-active" : ""}
                      >
                        {g}
                      </Button>
                    ),
                  )}
                  <SelectField
                    label="Сортування сцен"
                    value={sort}
                    onChange={setSort}
                    options={[
                      { value: "recommended", label: "Добірка DubRoom" },
                      { value: "short", label: "Спочатку короткі" },
                      { value: "characters", label: "Більше персонажів" },
                    ]}
                  />
                </div>
                {advanced && (
                  <div className="advanced-filters">
                    <SelectField
                      label="Кількість персонажів"
                      value={players}
                      onChange={setPlayers}
                      options={[
                        { value: "any", label: "Усі персонажі" },
                        { value: "1", label: "Один персонаж" },
                        { value: "2", label: "Два персонажі" },
                        { value: "group", label: "3+ персонажі" },
                      ]}
                    />
                    <SelectField
                      label="Складність сцени"
                      value={difficulty}
                      onChange={setDifficulty}
                      options={[
                        { value: "any", label: "Будь-яка складність" },
                        "Легка",
                        "Середня",
                        "Складна",
                      ]}
                    />
                    <SelectField
                      label="Тривалість сцени"
                      value={length}
                      onChange={setLength}
                      options={[
                        { value: "any", label: "Будь-яка тривалість" },
                        { value: "30", label: "До 30 секунд" },
                        { value: "60", label: "До хвилини" },
                      ]}
                    />
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setPlayers("any");
                        setDifficulty("any");
                        setLength("any");
                        setGenre("Усі сцени");
                        setSearch("");
                      }}
                    >
                      Скинути
                    </Button>
                  </div>
                )}
                <div className="scene-grid">{filtered.map(sceneCard)}</div>
                {!filtered.length && (
                  <Empty
                    title={
                      view === "saved"
                        ? "Збережи щось на потім"
                        : view === "templates"
                          ? "Тут буде твоя перша сцена"
                          : "Такої сцени ще немає"
                    }
                    action={
                      <Button
                        onClick={() =>
                          view === "templates"
                            ? requireUser() && setUpload(true)
                            : navigate("workshop")
                        }
                      >
                        {view === "templates"
                          ? "Завантажити кліп"
                          : "Відкрити Workshop"}
                      </Button>
                    }
                  >
                    {view === "saved"
                      ? "Натисни закладку на будь-якій сцені."
                      : view === "templates"
                        ? "Додай кліп, персонажів і кілька реплік."
                        : "Спробуй інший запит або зміни фільтри."}
                  </Empty>
                )}
              </section>
            </>
          ) : view === "challenges" ? (
            <>
              <div className="page-heading">
                <div className="eyebrow">CHALLENGES</div>
                <h1>
                  Спробуй іншу роль<span>.</span>
                </h1>
                <p>Маленькі правила, які змінюють усе.</p>
              </div>
              <div className="challenge-grid">
                {[
                  {
                    title: "Сцена дня",
                    tag: "ЩОДЕННИЙ ВИКЛИК",
                    text: "Одна сцена. Безліч інтерпретацій. Якою буде твоя?",
                    scene:
                      initialScenes[
                        Math.floor(Date.now() / 86400000) % initialScenes.length
                      ],
                    mode: "studio",
                    solo: true,
                  },
                  {
                    title: "Без сценарію",
                    tag: "IMPROV",
                    text: "Забудь підготовлений текст. Вигадай діалог просто під час запису.",
                    scene: initialScenes[2],
                    mode: "improv",
                    solo: false,
                  },
                  {
                    title: "Один голос — усі ролі",
                    tag: "SOLO CHALLENGE",
                    text: "Чотири персонажі. Один актор. Чи впізнають друзі твій голос?",
                    scene: initialScenes[5],
                    mode: "studio",
                    solo: true,
                  },
                  {
                    title: "З першого дубля",
                    tag: "LIVE DUB",
                    text: "Спільний прохід без пауз. Наступна репліка вже на підході.",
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
                        Прийняти виклик <ArrowUpRight />
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          ) : view === "dubs" ? (
            <>
              <div className="page-heading">
                <div className="eyebrow">ТВОЯ ТВОРЧІСТЬ</div>
                <h1>
                  Кожному голосу — своя історія<span>.</span>
                </h1>
                <p>Продовжуй запис або повернись до готових озвучень.</p>
              </div>
              <div className="profile-stats">
                <div>
                  <strong>{drafts.length}</strong>
                  <span>Сесій</span>
                </div>
                <div>
                  <strong>
                    {drafts.filter((d) => d.phase === "premiere").length}
                  </strong>
                  <span>Готових відео</span>
                </div>
                <div>
                  <strong>{drafts.reduce((n, d) => n + d.approved, 0)}</strong>
                  <span>Підтверджених реплік</span>
                </div>
              </div>
              <Tabs defaultValue="sessions">
                <TabsList>
                  <TabsTrigger value="sessions">Сесії та чернетки</TabsTrigger>
                  <TabsTrigger value="published">
                    Збережені озвучення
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
                              ? "ГОТОВО ДО ПЕРЕГЛЯДУ"
                              : d.phase === "lobby"
                                ? "КІМНАТА"
                                : "ЗАПИС ТРИВАЄ"}
                          </span>
                          <h3>{d.title}</h3>
                          <p>
                            {d.approved}/{d.total} реплік ·{" "}
                            {new Date(d.created_at).toLocaleDateString("uk-UA")}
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
                      title="Твій перший дубль попереду"
                      action={
                        <Button onClick={() => navigate("workshop")}>
                          Обрати сцену
                        </Button>
                      }
                    >
                      Почни озвучення — ми збережемо прогрес тут.
                    </Empty>
                  )}
                </TabsContent>
                <TabsContent value="published">
                  <div className="scene-grid">
                    {posts
                      .filter((p) => p.user_id === user?.id)
                      .map((p) => (
                        <PostCard
                          key={p.id}
                          post={p}
                          onOpen={() => showPost(p.id)}
                          onLike={async () => {
                            try {
                              await api(`posts/${p.id}/like`, {
                                liked: !p.liked,
                              });
                              setPosts((items) =>
                                items.map((x) =>
                                  x.id === p.id
                                    ? {
                                        ...x,
                                        liked: !x.liked,
                                        likes: x.likes + (x.liked ? -1 : 1),
                                      }
                                    : x,
                                ),
                              );
                            } catch (e) {
                              notify(e);
                            }
                          }}
                        />
                      ))}
                  </div>
                  {!posts.some((p) => p.user_id === user?.id) && (
                    <Empty title="Ще немає збережених робіт">
                      Збережи відео після прем’єри, щоб воно з’явилося тут.
                    </Empty>
                  )}
                </TabsContent>
              </Tabs>
            </>
          ) : view === "community" ? (
            <>
              <div className="page-heading">
                <div className="eyebrow">СПІЛЬНОТА</div>
                <h1>
                  Одна сцена. Тисячі можливостей<span>.</span>
                </h1>
                <p>Надихайся чужими версіями — і створюй свою.</p>
              </div>
              <div className="community-grid scene-grid">
                {posts
                  .filter((p) => p.visibility === "public")
                  .map((p) => (
                    <PostCard
                      key={p.id}
                      post={p}
                      onOpen={() => showPost(p.id)}
                      onLike={async () => {
                        if (!requireUser()) return;
                        try {
                          await api(`posts/${p.id}/like`, { liked: !p.liked });
                          setPosts((v) =>
                            v.map((x) =>
                              x.id === p.id
                                ? {
                                    ...x,
                                    liked: !x.liked,
                                    likes: x.likes + (x.liked ? -1 : 1),
                                  }
                                : x,
                            ),
                          );
                        } catch (e) {
                          notify(e);
                        }
                      }}
                    />
                  ))}
              </div>
              {!posts.some((p) => p.visibility === "public") && (
                <Empty
                  title="Перший голос може бути твоїм"
                  action={
                    <Button onClick={() => navigate("workshop")}>
                      Створити першу озвучку
                    </Button>
                  }
                >
                  Опублікуй готовий дубль після прем’єри. Інші зможуть зробити
                  власну версію цієї сцени.
                </Empty>
              )}
            </>
          ) : null}
          <footer className="page-footer">
            <span>
              <AudioLines size={16} />
              Створено для голосів, що хочуть бути почутими.
            </span>
            <a
              href="https://studio.blender.org/films/"
              target="_blank"
              rel="noreferrer"
            >
              Відео Blender · Creative Commons
            </a>
          </footer>
        </main>
      </div>
      <Dialog
        open={!!selected}
        onOpenChange={(v) => {
          if (!v) {
            setSelected(null);
            if (!room) window.history.replaceState({}, "", "/");
          }
        }}
      >
        <DialogContent className="scene-dialog">
          {selected && (
            <>
              <DialogHeader>
                <div className="dialog-kicker">
                  {selected.genre} · ТВОРЧА ОЗВУЧКА
                </div>
                <DialogTitle>{selected.title}</DialogTitle>
                <DialogDescription>{selected.description}</DialogDescription>
              </DialogHeader>
              <SceneVideo scene={selected} />
              <div className="detail-stats">
                <span>
                  <Clock size={16} />
                  {time(selected.duration)}
                </span>
                <span>
                  <Users size={16} />
                  {selected.characters.length} персонажі
                </span>
                <span>
                  <Mic2 size={16} />
                  {selected.lines.length} реплік
                </span>
                <span className="difficulty easy">{selected.difficulty}</span>
              </div>
              <div className="character-chips">
                {selected.characters.map((c) => (
                  <span
                    key={c.id}
                    style={{ color: c.color, background: c.color + "18" }}
                  >
                    {c.name}
                  </span>
                ))}
              </div>
              <p className="hint">
                {selected.owner
                  ? "Авторський шаблон"
                  : "Авторський творчий сценарій до відкритого відео; репліки не є транскрипцією оригіналу."}{" "}
                · {selected.language} · v{selected.version}
              </p>
              <div className="detail-actions">
                <Button
                  onClick={() => createSession(selected, true)}
                  disabled={busy}
                >
                  <Mic2 />
                  Озвучити самому
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => createSession(selected, false)}
                  disabled={busy}
                >
                  <Users />З друзями
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Зберегти сцену"
                  onClick={() => saveScene(selected)}
                >
                  <Bookmark
                    fill={saved.includes(selected.id) ? "currentColor" : "none"}
                  />
                </Button>
              </div>
              <div className="detail-footer">
                <button
                  onClick={() => {
                    if (requireUser()) {
                      setEditing(selected);
                      setSelected(null);
                      setView("editor");
                    }
                  }}
                >
                  <Pencil size={14} />
                  Змінити сценарій
                </button>
                {selected.source && (
                  <a href={selected.source} target="_blank" rel="noreferrer">
                    {selected.license}
                  </a>
                )}
                <button
                  aria-label="Поскаржитися на сцену"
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
          setEditing(s);
          setView("editor");
          setRoom(null);
        }}
      />
      <Dialog open={profileOpen} onOpenChange={setProfileOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Твій голос має ім’я</DialogTitle>
            <DialogDescription>
              Його бачитимуть учасники твоїх кімнат і автори спільноти.
            </DialogDescription>
          </DialogHeader>
          <label className="field">
            Ім’я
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
                const result = await api("profile", { name: profileName });
                setUser(result.user);
                setProfileOpen(false);
                toast.success("Профіль оновлено");
              } catch (e) {
                notify(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            Зберегти
          </Button>
          <a
            className="signout-link"
            href="/signout-with-chatgpt?return_to=/"
            target="_top"
          >
            Вийти з облікового запису
          </a>
        </DialogContent>
      </Dialog>
      <Dialog open={joinOpen} onOpenChange={setJoinOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Тебе вже чекають?</DialogTitle>
            <DialogDescription>
              Встав посилання-запрошення від ведучого кімнати.
            </DialogDescription>
          </DialogHeader>
          <Input
            aria-label="Запрошення до кімнати"
            value={joinedUrl}
            onChange={(e) => setJoinedUrl(e.target.value)}
            placeholder="Посилання DubRoom"
          />
          <Button
            onClick={() => {
              try {
                const u = new URL(joinedUrl);
                if (
                  u.origin !== window.location.origin ||
                  !u.searchParams.get("room")
                )
                  throw new Error("Встав запрошення з цього сайту DubRoom.");
                const target = {
                  id: u.searchParams.get("room")!,
                  invite: u.searchParams.get("invite") || undefined,
                };
                window.history.replaceState({}, "", u.pathname + u.search);
                setRoom(target);
                setView("room");
                setJoinOpen(false);
              } catch (e) {
                notify(e);
              }
            }}
          >
            Приєднатися
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!post}
        onOpenChange={(v) => {
          if (!v) {
            setPost(null);
            window.history.replaceState({}, "", "/");
          }
        }}
      >
        <DialogContent className="post-dialog">
          {post && (
            <>
              <DialogHeader>
                <DialogTitle>{post.title}</DialogTitle>
                <DialogDescription>
                  Озвучення {post.name} ·{" "}
                  {post.visibility === "public"
                    ? "Спільнота"
                    : post.visibility === "unlisted"
                      ? "За посиланням"
                      : "Приватне"}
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
                  onClick={() => {
                    const scene = post.snapshot,
                      postId = post.id;
                    setPost(null);
                    void createSession(scene, true, "studio", postId);
                  }}
                >
                  <Mic2 />
                  Створити свою версію
                </Button>
                <Button
                  variant="secondary"
                  onClick={() =>
                    share(`${window.location.origin}/?dub=${post.id}`)
                  }
                >
                  <Share2 />
                  Поділитися
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Поскаржитися на озвучення"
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
                  if (!requireUser() || !comment.trim()) return;
                  try {
                    await api(`posts/${post.id}/comment`, { text: comment });
                    await showPost(post.id);
                    setComment("");
                  } catch (e) {
                    notify(e);
                  }
                }}
              >
                <Input
                  aria-label="Коментар"
                  placeholder="Що скажеш про цю версію?"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  maxLength={1000}
                />
                <Button type="submit" disabled={!comment.trim()}>
                  Надіслати
                </Button>
              </form>
              {post.user_id === user?.id && post.visibility !== "private" && (
                <Button
                  variant="ghost"
                  onClick={async () => {
                    try {
                      await api(`posts/${post.id}`, undefined, "DELETE");
                      setPost({ ...post, visibility: "private" });
                      setPosts((p) =>
                        p.map((x) =>
                          x.id === post.id
                            ? { ...x, visibility: "private" }
                            : x,
                        ),
                      );
                      toast.success("Озвучення тепер приватне");
                    } catch (e) {
                      notify(e);
                    }
                  }}
                >
                  Зробити приватним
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
            <DialogTitle>Повідомити про проблему</DialogTitle>
            <DialogDescription>
              Опиши порушення або питання щодо прав на цей контент. Звернення
              буде збережено для перевірки.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label="Причина скарги"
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
                toast.success("Звернення збережено");
              } catch (e) {
                notify(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            Надіслати звернення
          </Button>
        </DialogContent>
      </Dialog>
    </SidebarProvider>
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
  return (
    <article className="scene-card">
      <div className="scene-image">
        <img src={post.snapshot.image || "/favicon.svg"} alt={post.title} />
        <button
          className="scene-play"
          style={{ opacity: 1 }}
          onClick={onOpen}
          aria-label={`Дивитися ${post.title}`}
        >
          <Play fill="currentColor" size={20} />
        </button>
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
            onClick={onLike}
            aria-label="Вподобати озвучення"
          >
            <Heart size={15} fill={post.liked ? "currentColor" : "none"} />
            {post.likes || 0}
          </button>
        </div>
      </div>
    </article>
  );
}
