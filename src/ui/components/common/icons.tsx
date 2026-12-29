// ─── Unified Icon Library (powered by lucide-react) ──────────────────────────
// Wraps official lucide-react icons so every component in Zago Care gets crisp,
// consistent vector icons while keeping existing imports 100% compatible.
// Custom brand emblems (OpenAI, Gemini, Claude, Zalo, Facebook, Telegram) are kept at the bottom.

import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Award,
  BarChart2,
  BarChart3,
  Bell,
  BellOff,
  Book,
  BookOpen,
  Bookmark,
  Bot,
  Box,
  Brain,
  Briefcase,
  Bug,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Clipboard,
  ClipboardList,
  Clock,
  Cloud,
  Coffee,
  Columns3,
  Compass,
  Cookie,
  Copy,
  Cpu,
  CreditCard,
  Crown,
  Database,
  Diamond,
  DollarSign,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  File,
  FileText,
  Filter,
  Flag,
  Flame,
  FlaskConical,
  Folder,
  FolderPlus,
  Ghost,
  Gift,
  Globe,
  GraduationCap,
  Hand,
  HardDrive,
  Hash,
  Headphones,
  Heart,
  HelpCircle,
  Home,
  Image,
  Inbox,
  Info,
  KeyRound,
  Keyboard,
  LayoutDashboard,
  LayoutGrid,
  Lightbulb,
  Link2,
  Lock,
  Mail,
  MapPin,
  Maximize2,
  Megaphone,
  Menu,
  MessageCircle,
  MessageSquare,
  Minimize2,
  Minus,
  Monitor,
  Moon,
  MoreHorizontal,
  Music,
  Package,
  Palette,
  Paperclip,
  Pause,
  Pencil,
  Phone,
  PhoneForwarded,
  PieChart,
  Pin,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Repeat,
  Reply,
  Rocket,
  Save,
  Search,
  Send,
  Server,
  Settings,
  Share2,
  Shield,
  ShoppingCart,
  Shuffle,
  SkipForward,
  SlidersHorizontal,
  Smartphone,
  Smile,
  Sparkles,
  Square,
  Star,
  Store,
  Sun,
  Tag,
  Target,
  Terminal,
  ThumbsUp,
  ToggleLeft,
  ToggleRight,
  Trash2,
  TrendingDown,
  TrendingUp,
  Truck,
  Undo2,
  Unlink,
  Upload,
  User,
  UserCheck,
  UserPlus,
  Users,
  Webhook,
  Wifi,
  WifiOff,
  Wrench,
  X,
  XCircle,
  Zap,
  type LucideIcon,
} from 'lucide-react';

type IconProps = { className?: string; size?: number };

function toSize(className?: string, size?: number): string {
  if (className?.includes('w-') || className?.includes('h-')) return className || '';
  return `w-${size || 5} h-${size || 5} ${className || ''}`;
}

function fromLucide(Icon: LucideIcon) {
  return ({ className, size }: IconProps) => (
    <Icon className={toSize(className, size)} strokeWidth={2} />
  );
}

// ── Navigation / Core ────────────────────────────────────────────────────────
export const DashboardIcon = fromLucide(LayoutDashboard);
export const MessageIcon = fromLucide(MessageSquare);
export const ChatIcon = fromLucide(MessageSquare);
export const MessageSquareIcon = fromLucide(MessageSquare);

// ── Users / People ───────────────────────────────────────────────────────────
export const UsersIcon = fromLucide(Users);
export const UserIcon = fromLucide(User);
export const UserPlusIcon = fromLucide(UserPlus);
export const UserCheckIcon = fromLucide(UserCheck);
export const FriendsIcon = fromLucide(Users);

// ── Analytics / Stats ────────────────────────────────────────────────────────
export const ChartIcon = fromLucide(BarChart2);
export const TrendingUpIcon = fromLucide(TrendingUp);
export const TrendingDownIcon = fromLucide(TrendingDown);
export const BarChartIcon = fromLucide(BarChart3);
export const PieChartIcon = fromLucide(PieChart);

// ── Marketing / Campaigns ────────────────────────────────────────────────────
export const CampaignIcon = fromLucide(Megaphone);
export const MegaphoneIcon = fromLucide(Megaphone);
export const BellIcon = fromLucide(Bell);
export const BellOffIcon = fromLucide(BellOff);

// ── AI / Automation ──────────────────────────────────────────────────────────
export const BotIcon = fromLucide(Bot);
export const BrainIcon = fromLucide(Brain);
export const SparklesIcon = fromLucide(Sparkles);
export const StarsIcon = fromLucide(Sparkles);
export const TagIcon = fromLucide(Tag);
export const LightningIcon = fromLucide(Zap);

// ── System / Settings ────────────────────────────────────────────────────────
export const SettingsIcon = fromLucide(Settings);
export const PaletteIcon = fromLucide(Palette);
export const LockIcon = fromLucide(Lock);
export const ShieldIcon = fromLucide(Shield);
export const GlobeIcon = fromLucide(Globe);
export const WrenchIcon = fromLucide(Wrench);

// ── Files / Media ────────────────────────────────────────────────────────────
export const FolderIcon = fromLucide(Folder);
export const FolderPlusIcon = fromLucide(FolderPlus);
export const FileIcon = fromLucide(File);
export const FileTextIcon = fromLucide(FileText);
export const ImageIcon = fromLucide(Image);
export const PaperclipIcon = fromLucide(Paperclip);

// ── Communication ────────────────────────────────────────────────────────────
export const MailIcon = fromLucide(Mail);
export const SendIcon = fromLucide(Send);
export const InboxIcon = fromLucide(Inbox);
export const PhoneIcon = fromLucide(Phone);
export const PhoneForwardedIcon = fromLucide(PhoneForwarded);

// ── Status / Feedback ────────────────────────────────────────────────────────
export const CheckIcon = fromLucide(Check);
export const CheckCircleIcon = fromLucide(CheckCircle2);
export const CloseIcon = fromLucide(X);
export const XCircleIcon = fromLucide(XCircle);
export const AlertIcon = fromLucide(AlertTriangle);
export const InfoIcon = fromLucide(Info);

// ── Actions ──────────────────────────────────────────────────────────────────
export const PlusIcon = fromLucide(Plus);
export const MinusIcon = fromLucide(Minus);
export const EditIcon = fromLucide(Pencil);
export const TrashIcon = fromLucide(Trash2);
export const CopyIcon = fromLucide(Copy);
export const SearchIcon = fromLucide(Search);
export const RefreshIcon = fromLucide(RefreshCw);
export const ShareIcon = fromLucide(Share2);
export const ExternalLinkIcon = fromLucide(ExternalLink);
export const DownloadIcon = fromLucide(Download);
export const UploadIcon = fromLucide(Upload);
export const ReplyIcon = fromLucide(Reply);

// ── Navigation / Arrows ──────────────────────────────────────────────────────
export const HomeIcon = fromLucide(Home);
export const MenuIcon = fromLucide(Menu);
export const MoreHorizontalIcon = fromLucide(MoreHorizontal);
export const ArrowLeftIcon = fromLucide(ArrowLeft);
export const ArrowRightIcon = fromLucide(ArrowRight);
export const ArrowUpIcon = fromLucide(ArrowUp);
export const ArrowDownIcon = fromLucide(ArrowDown);
export const ChevronUpIcon = fromLucide(ChevronUp);
export const ChevronDownIcon = fromLucide(ChevronDown);
export const ChevronLeftIcon = fromLucide(ChevronLeft);
export const ChevronRightIcon = fromLucide(ChevronRight);

// ── Playback ─────────────────────────────────────────────────────────────────
export const PlayIcon = fromLucide(Play);
export const PauseIcon = fromLucide(Pause);

// ── Business ─────────────────────────────────────────────────────────────────
export const ShoppingCartIcon = fromLucide(ShoppingCart);
export const PackageIcon = fromLucide(Package);
export const TruckIcon = fromLucide(Truck);
export const CreditCardIcon = fromLucide(CreditCard);
export const DollarIcon = fromLucide(DollarSign);
export const StoreIcon = fromLucide(Store);

// ── Misc ─────────────────────────────────────────────────────────────────────
export const CalendarIcon = fromLucide(Calendar);
export const ClockIcon = fromLucide(Clock);
export const StarIcon = fromLucide(Star);
export const HeartIcon = fromLucide(Heart);
export const GiftIcon = fromLucide(Gift);
export const TargetIcon = fromLucide(Target);
export const BookmarkIcon = fromLucide(Bookmark);
export const PinIcon = fromLucide(Pin);
export const MapPinIcon = fromLucide(MapPin);
export const LinkIcon = fromLucide(Link2);
export const UnlinkIcon = fromLucide(Unlink);
export const DatabaseIcon = fromLucide(Database);
export const BookIcon = fromLucide(Book);
export const ClipboardIcon = fromLucide(Clipboard);
export const ClipboardListIcon = fromLucide(ClipboardList);
export const CheckSquareIcon = fromLucide(CheckSquare);
export const KeyIcon = fromLucide(KeyRound);
export const RocketIcon = fromLucide(Rocket);
export const CrownIcon = fromLucide(Crown);
export const HardDriveIcon = fromLucide(HardDrive);
export const TerminalIcon = fromLucide(Terminal);
export const CoffeeIcon = fromLucide(Coffee);
export const ServerIcon = fromLucide(Server);
export const PluginIcon = fromLucide(Plug);
export const WebhookIcon = fromLucide(Webhook);
export const WifiIcon = fromLucide(Wifi);
export const WifiOffIcon = fromLucide(WifiOff);
export const BoxIcon = fromLucide(Box);
export const LayoutIcon = fromLucide(LayoutGrid);
export const ColumnsIcon = fromLucide(Columns3);
export const HashIcon = fromLucide(Hash);
export const ActivityIcon = fromLucide(Activity);
export const FilterIcon = fromLucide(Filter);
export const SlidersIcon = fromLucide(SlidersHorizontal);
export const ToggleLeftIcon = fromLucide(ToggleLeft);
export const ToggleRightIcon = fromLucide(ToggleRight);
export const MaximizeIcon = fromLucide(Maximize2);
export const MinimizeIcon = fromLucide(Minimize2);
export const ThumbsUpIcon = fromLucide(ThumbsUp);
export const MessageCircleIcon = fromLucide(MessageCircle);
export const GhostIcon = fromLucide(Ghost);
export const BugIcon = fromLucide(Bug);
export const ShuffleIcon = fromLucide(Shuffle);
export const RepeatIcon = fromLucide(Repeat);
export const UndoIcon = fromLucide(Undo2);
export const EyeIcon = fromLucide(Eye);
export const EyeOffIcon = fromLucide(EyeOff);
export const MonitorIcon = fromLucide(Monitor);
export const SmartphoneIcon = fromLucide(Smartphone);
export const SunIcon = fromLucide(Sun);
export const MoonIcon = fromLucide(Moon);
export const HeadphonesIcon = fromLucide(Headphones);
export const AwardIcon = fromLucide(Award);
export const WaveIcon = fromLucide(Hand);
export const CircleIcon = fromLucide(Circle);
export const FlagIcon = fromLucide(Flag);
export const SmileIcon = fromLucide(Smile);
export const BriefcaseIcon = fromLucide(Briefcase);
export const MusicIcon = fromLucide(Music);
export const CloudIcon = fromLucide(Cloud);
export const SaveIcon = fromLucide(Save);
export const LightbulbIcon = fromLucide(Lightbulb);
export const HelpCircleIcon = fromLucide(HelpCircle);
export const DiamondIcon = fromLucide(Diamond);
export const SkipForwardIcon = fromLucide(SkipForward);
export const FlameIcon = fromLucide(Flame);
export const FlaskIcon = fromLucide(FlaskConical);
export const KeyboardIcon = fromLucide(Keyboard);
export const StopCircleIcon = fromLucide(Square);
export const GraduationCapIcon = fromLucide(GraduationCap);
export const CookieIcon = fromLucide(Cookie);
export const BookOpenIcon = fromLucide(BookOpen);
export const CpuIcon = fromLucide(Cpu);
export const CompassIcon = fromLucide(Compass);

// ─── AI Model Brand Logos (clean vector SVG emblems) ─────────────────────────

export const OpenAILogoIcon = ({ className, size }: IconProps) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={toSize(className, size)}>
    <path d="M22.28 9.82a5.98 5.98 0 0 0-.52-4.91 6.05 6.05 0 0 0-6.51-2.9A6.07 6.07 0 0 0 4.98 4.18a5.98 5.98 0 0 0-4 2.9 6.05 6.05 0 0 0 .74 7.1 5.98 5.98 0 0 0 .51 4.91 6.05 6.05 0 0 0 6.51 2.9 5.98 5.98 0 0 0 4.5 2.01 6.06 6.06 0 0 0 5.77-4.21 5.99 5.99 0 0 0 4-2.9 6.06 6.06 0 0 0-.73-7.07zM13.26 22.43a4.48 4.48 0 0 1-2.88-1.04l.14-.08 4.78-2.76a.8.8 0 0 0 .39-.68v-6.74l2.02 1.17a.07.07 0 0 1 .04.05v5.58a4.5 4.5 0 0 1-4.49 4.5zm-9.66-4.13a4.47 4.47 0 0 1-.54-3.01l.14.09 4.78 2.76a.77.77 0 0 0 .78 0l5.84-3.37v2.33a.08.08 0 0 1-.03.06l-4.84 2.79a4.5 4.5 0 0 1-6.13-1.65zM2.34 7.9a4.49 4.49 0 0 1 2.37-1.97V11.6a.77.77 0 0 0 .39.68l5.81 3.35-2.02 1.17a.08.08 0 0 1-.07 0L4 14.01A4.5 4.5 0 0 1 2.34 7.9zm16.6 3.86-5.84-3.38 2.02-1.16a.08.08 0 0 1 .07 0l4.83 2.79a4.49 4.49 0 0 1-.68 8.1v-5.68a.79.79 0 0 0-.4-.67zm2.01-3.02-.14-.09-4.77-2.78a.78.78 0 0 0-.79 0L9.41 9.23V6.9a.07.07 0 0 1 .03-.06l4.83-2.79a4.5 4.5 0 0 1 6.68 4.66zM8.31 12.86l-2.02-1.16a.08.08 0 0 1-.04-.06V6.07a4.5 4.5 0 0 1 7.38-3.45l-.14.08-4.78 2.76a.8.8 0 0 0-.39.68zm1.1-2.36 2.6-1.5 2.6 1.5v3l-2.6 1.5-2.6-1.5z" />
  </svg>
);

export const ClaudeLogoIcon = ({ className, size }: IconProps) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={toSize(className, size)}>
    <path d="M12 2.2c.55 0 1 .45 1 1v5.6l3.96-3.96a1 1 0 1 1 1.41 1.41L14.41 10.2h5.59a1 1 0 1 1 0 2h-5.59l3.96 3.96a1 1 0 0 1-1.41 1.41L13 13.61v5.59a1 1 0 1 1-2 0v-5.59l-3.96 3.96a1 1 0 0 1-1.41-1.41l3.96-3.96H4a1 1 0 1 1 0-2h5.59L5.63 6.25a1 1 0 0 1 1.41-1.41L11 8.8V3.2c0-.55.45-1 1-1z" />
  </svg>
);

export const GeminiLogoIcon = ({ className, size }: IconProps) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={toSize(className, size)}>
    <path d="M12 2C12.7 7.1 16.9 11.3 22 12c-5.1.7-9.3 4.9-10 10-.7-5.1-4.9-9.3-10-10 5.1-.7 9.3-4.9 10-10z" />
  </svg>
);

export const CodexLogoIcon = ({ className, size }: IconProps) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" className={toSize(className, size)}>
    <polygon points="12 2 21 7 21 17 12 22 3 17 3 7 12 2" />
    <polyline points="9.5 9.5 7 12 9.5 14.5" />
    <polyline points="14.5 9.5 17 12 14.5 14.5" />
    <line x1="12.8" y1="8.8" x2="11.2" y2="15.2" />
  </svg>
);

export const DeepSeekLogoIcon = ({ className, size }: IconProps) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={toSize(className, size)}>
    <path d="M3 14c1.5-4.5 5.5-7 10-7 3.5 0 6.5 1.8 8 4.5-1.2 1.2-2.8 2-4.5 2.2-1.8 2.8-5 4.3-8.5 4.3-2.2 0-4-.8-5-2z" />
    <circle cx="15" cy="10.5" r="1" fill="currentColor" />
  </svg>
);

export const OpenRouterLogoIcon = ({ className, size }: IconProps) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={toSize(className, size)}>
    <circle cx="5" cy="12" r="2.5" />
    <circle cx="19" cy="6" r="2.5" />
    <circle cx="19" cy="18" r="2.5" />
    <path d="M7.5 12h4l5-5" />
    <path d="M11.5 12l5 5" />
  </svg>
);

export const AIModelLogo = ({ platform, className = 'w-4 h-4' }: { platform?: string; className?: string }) => {
  const p = String(platform || '').toLowerCase();
  if (p.includes('claude') || p.includes('anthropic')) return <ClaudeLogoIcon className={className} />;
  if (p.includes('gemini') || p.includes('google')) return <GeminiLogoIcon className={className} />;
  if (p.includes('codex')) return <CodexLogoIcon className={className} />;
  if (p.includes('deepseek')) return <DeepSeekLogoIcon className={className} />;
  if (p.includes('openrouter')) return <OpenRouterLogoIcon className={className} />;
  if (p.includes('openai') || p.includes('chatgpt') || p.includes('gpt')) return <OpenAILogoIcon className={className} />;
  return <BotIcon className={className} />;
};

// ─── Messaging Platform Brand Logos (Zalo / Facebook / Telegram / System) ────

export const ZaloLogoIcon = ({ className, size }: IconProps) => (
  <svg viewBox="0 0 24 24" fill="none" className={toSize(className, size)}>
    <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#0068FF" />
    <path d="M6.8 8.2h5.9l-5.6 7.6h6.1" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="16.4" cy="14.1" r="2.1" stroke="#FFFFFF" strokeWidth="1.8" />
  </svg>
);

export const FacebookLogoIcon = ({ className, size }: IconProps) => (
  <svg viewBox="0 0 24 24" fill="none" className={toSize(className, size)}>
    <circle cx="12" cy="12" r="10" fill="#1877F2" />
    <path d="M15.1 12.6l.4-2.6h-2.5V8.3c0-.7.35-1.4 1.48-1.4h1.15V4.7S14.6 4.5 13.6 4.5c-2.08 0-3.44 1.26-3.44 3.54V10H7.9v2.6h2.26V19.9a9.1 9.1 0 0 0 2.84 0V12.6h2.1z" fill="#FFFFFF" />
  </svg>
);

export const TelegramLogoIcon = ({ className, size }: IconProps) => (
  <svg viewBox="0 0 24 24" fill="none" className={toSize(className, size)}>
    <circle cx="12" cy="12" r="10" fill="#26A5E4" />
    <path d="M17.2 7.4L5.8 11.8c-.78.31-.77.75-.14.94l2.92.91 6.76-4.26c.32-.2.61-.09.37.12l-5.48 4.95-.21 3.04c.31 0 .44-.14.62-.31l1.48-1.44 3.08 2.27c.57.31.98.15 1.12-.52l2.03-9.56c.21-.83-.32-1.21-.95-.54z" fill="#FFFFFF" />
  </svg>
);

export const ChannelPlatformLogo = ({ channel, className = 'w-4 h-4' }: { channel?: string; className?: string }) => {
  const c = String(channel || '').toLowerCase();
  if (c.includes('zalo')) return <ZaloLogoIcon className={className} />;
  if (c.includes('facebook') || c === 'fb') return <FacebookLogoIcon className={className} />;
  if (c.includes('telegram') || c === 'tg') return <TelegramLogoIcon className={className} />;
  return <SparklesIcon className={`${className} text-purple-500`} />;
};
