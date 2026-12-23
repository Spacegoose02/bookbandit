import "./app/pageStyles";
import { Suspense, useEffect } from "react";
import { Navigate, Route, Routes } from "react-router";
import { api } from "./api/client";
import { Layout } from "./app/Layout";
import { SignIn } from "./auth/SignIn";
import { useSession } from "./app/session";
import { useConnectAfterSignIn } from "./assistants/afterSignIn";
import { lazyPage } from "./app/lazyPage";
import { ClubPage } from "./bookclub/BookClub";
import { StickerBookPage } from "./kid/Rewards";
import { NotificationsPage } from "./personal/Notifications";
import { AdminLayout } from "./admin/AdminLayout";
import { KidHome } from "./kid/KidHome";
import { BookPage } from "./library/BookPage";
import { BrowsePage } from "./library/BrowsePage";
import { HomePage } from "./library/HomePage";
import { flushAllPending } from "./reader/progressSync";
import { sendStoredTime } from "./reader/offlineTime";
import { StorytellerGate } from "./storyteller/StorytellerGate";

// Pages most people never open (admin, settings, Barnaby, the readers...) load on first visit, so
// the first screen comes up faster. Home, the library and book pages stay in the main bundle.
const AdminHome = lazyPage(() => import("./admin/AdminHome"), "AdminHome");
const ConnectionsPage = lazyPage(() => import("./admin/ConnectionsPage"), "ConnectionsPage");
const InboxPage = lazyPage(() => import("./admin/InboxPage"), "InboxPage");
const ReviewPage = lazyPage(() => import("./admin/InboxPage"), "ReviewPage");
const PeoplePage = lazyPage(() => import("./admin/PeoplePage"), "PeoplePage");
const FamilyPage = lazyPage(() => import("./family/FamilyPage"), "FamilyPage");
const KidPage = lazyPage(() => import("./family/FamilyPage"), "KidPage");
const EreadersPage = lazyPage(() => import("./ereader/EreadersPage"), "EreadersPage");
const ReaderPage = lazyPage(() => import("./reader/ReaderPage"), "ReaderPage");
const RequestsPage = lazyPage(() => import("./requests/RequestsPage"), "RequestsPage");
const SettingsPage = lazyPage(() => import("./themes/ThemePicker"), "SettingsPage");
const AiSettingsPage = lazyPage(() => import("./ai/AiSettingsPage"), "AiSettingsPage");
const BarnabyPage = lazyPage(() => import("./ai/BarnabyPage"), "BarnabyPage");
const FamilyAiPage = lazyPage(() => import("./ai/FamilyAiPage"), "FamilyAiPage");
const FindBookPage = lazyPage(() => import("./ai/FindBookPage"), "FindBookPage");
const ListenPage = lazyPage(() => import("./audio/ListenPage"), "ListenPage");
const ManageCategoriesPage = lazyPage(() => import("./discover/ManageCategoriesPage"), "ManageCategoriesPage");
const AudioAdminPage = lazyPage(() => import("./audio/AudioAdminPage"), "AudioAdminPage");
const StorytellerPage = lazyPage(() => import("./storyteller/StorytellerPage"), "StorytellerPage");
const StorytellerSetup = lazyPage(() => import("./storyteller/StorytellerSetup"), "StorytellerSetup");
const CategoriesPage = lazyPage(() => import("./discover/CategoriesPage"), "CategoriesPage");
const CategoryPageView = lazyPage(() => import("./discover/CategoriesPage"), "CategoryPageView");
const CookbookPage = lazyPage(() => import("./discover/CookbookPage"), "CookbookPage");
const DiscoverPage = lazyPage(() => import("./discover/DiscoverPage"), "DiscoverPage");
const KindleImportPage = lazyPage(() => import("./discover/KindleImportPage"), "KindleImportPage");
const ImportPage = lazyPage(() => import("./imports/ImportPage"), "ImportPage");
const SeriesListPage = lazyPage(() => import("./series/SeriesListPage"), "SeriesListPage");
const SeriesPage = lazyPage(() => import("./series/SeriesPage"), "SeriesPage");
const NarrationSettingsPage = lazyPage(() => import("./readaloud/NarrationSettingsPage"), "NarrationSettingsPage");
const LibrarianLayout = lazyPage(() => import("./librarian/LibrarianLayout"), "LibrarianLayout");
const HealthPage = lazyPage(() => import("./librarian/HealthPage"), "HealthPage");
const DuplicatesPage = lazyPage(() => import("./librarian/DuplicatesPage"), "DuplicatesPage");
const BooksPage = lazyPage(() => import("./librarian/BooksPage"), "BooksPage");
const ConvertPage = lazyPage(() => import("./librarian/ConvertPage"), "ConvertPage");
const MyBooksPage = lazyPage(() => import("./personal/MyBooksPage"), "MyBooksPage");
const ConnectPage = lazyPage(() => import("./assistants/ConnectPage"), "ConnectPage");
const SavedPage = lazyPage(() => import("./offline/SavedPage"), "SavedPage");

export function App() {
  const { me } = useSession();
  useConnectAfterSignIn(!!me);

  // Send any reading positions and reading time saved while offline, now and whenever the network returns.
  useEffect(() => {
    if (!me) return;
    const flush = () => {
      void flushAllPending(api, localStorage);
      void sendStoredTime(api, localStorage, me.id);
    };
    flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, [me]);

  return (
    <Suspense fallback={<div className="bb-boot" aria-busy="true" />}>
      <Routes>
        <Route path="/who" element={<SignIn switching />} />
        <Route path="/read/:id" element={me ? <ReaderPage /> : null} />
        <Route path="/storyteller" element={me ? <StorytellerPage /> : null} />
        <Route path="/cook/:id" element={me ? <CookbookPage /> : null} />
        <Route element={<Layout />}>
          <Route index element={me?.isKid ? <StorytellerGate fallback={<KidHome />} /> : <HomePage />} />
          <Route path="browse" element={me?.isKid ? <Navigate to="/" replace /> : <BrowsePage />} />
          <Route path="book/:id" element={<BookPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="stickers" element={<StickerBookPage />} />
          <Route path="requests" element={<RequestsPage />} />
          <Route path="barnaby" element={<BarnabyPage />} />
          <Route path="barnaby/family" element={<FamilyAiPage />} />
          <Route path="barnaby/find" element={<FindBookPage />} />
          <Route path="barnaby/settings" element={<AiSettingsPage />} />
          <Route path="listen/:id" element={<ListenPage />} />
          <Route path="club/:id" element={<ClubPage />} /> {/* family book club */}
          <Route path="storyteller/setup" element={<StorytellerSetup />} />
          <Route path="discover" element={<DiscoverPage />} />
          <Route path="discover/kindle-import" element={<KindleImportPage />} />
          <Route path="series" element={<SeriesListPage />} />
          <Route path="series/:id" element={<SeriesPage />} />
          <Route path="categories" element={<CategoriesPage />} />
          <Route path="categories/:id" element={<CategoryPageView />} />
          <Route path="settings/ereaders" element={<EreadersPage />} />
          <Route path="connect" element={<ConnectPage />} /> {/* AI assistants asking to connect */}
          <Route path="saved" element={<SavedPage />} />
          <Route path="readaloud/settings" element={<NarrationSettingsPage />} /> {/* ws/readaloud */}
          {/* ws/personal */}
          <Route path="my" element={<MyBooksPage tab="shelves" />} />
          <Route path="my/shelf/:shelfId" element={<MyBooksPage tab="shelves" />} />
          <Route path="my/stats" element={<MyBooksPage tab="stats" />} />
          <Route path="my/ratings" element={<MyBooksPage tab="ratings" />} />
          <Route path="my/authors" element={<MyBooksPage tab="authors" />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="admin" element={<AdminLayout area="admin" />}>
            <Route index element={<AdminHome />} />
            <Route path="inbox" element={<InboxPage />} />
            <Route path="review" element={<ReviewPage />} />
            <Route path="people" element={<PeoplePage />} />
            <Route path="settings" element={<ConnectionsPage />} />
            <Route path="import" element={<ImportPage />} />
            <Route path="audio" element={<AudioAdminPage />} />
            <Route path="categories" element={<ManageCategoriesPage />} /> {/* ws/discover */}
            <Route path="librarian" element={<LibrarianLayout />}>
              <Route index element={<HealthPage />} />
              <Route path="duplicates" element={<DuplicatesPage />} />
              <Route path="books" element={<BooksPage />} />
              <Route path="convert" element={<ConvertPage />} />
            </Route>
          </Route>
          <Route path="family" element={<AdminLayout area="family" />}>
            <Route index element={<FamilyPage />} />
            <Route path="kids/:id" element={<KidPage />} />
            <Route path="people" element={<PeoplePage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
