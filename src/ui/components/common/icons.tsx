// ─── Unified Icon Library (100% powered by lucide-react, zero raw hand-drawn SVGs) ───
// Wraps official lucide-react icons so every component in Zago Care uses one crisp,
// consistent icon library while keeping all existing imports 100% compatible.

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
  Code2,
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
  Network,
  Orbit,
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
  Waves,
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

function fromLucide(Icon: LucideIcon, extraClass = '') {
  return ({ className, size }: IconProps) => (
    <Icon className={`${toSize(className, size)} ${extraClass}`.trim()} strokeWidth={2} />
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

// ─── AI Model & Platform Library Icons (100% lucide-react, zero raw vector SVGs) ───
export const OpenAILogoIcon = fromLucide(Orbit);
export const ClaudeLogoIcon = fromLucide(Sparkles);
export const GeminiLogoIcon = fromLucide(Sparkles);
export const CodexLogoIcon = fromLucide(Code2);
export const DeepSeekLogoIcon = fromLucide(Waves);
export const OpenRouterLogoIcon = fromLucide(Network);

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

export const ZaloLogoIcon = fromLucide(MessageCircle, 'text-blue-500');
export const FacebookLogoIcon = fromLucide(Globe, 'text-indigo-500');
export const TelegramLogoIcon = fromLucide(Send, 'text-sky-500');

export const ChannelPlatformLogo = ({ channel, className = 'w-4 h-4' }: { channel?: string; className?: string }) => {
  const c = String(channel || '').toLowerCase();
  if (c.includes('zalo')) return <ZaloLogoIcon className={className} />;
  if (c.includes('facebook') || c === 'fb') return <FacebookLogoIcon className={className} />;
  if (c.includes('telegram') || c === 'tg') return <TelegramLogoIcon className={className} />;
  return <SparklesIcon className={`${className} text-purple-500`} />;
};
