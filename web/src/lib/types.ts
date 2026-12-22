export interface AuthUser {
  authenticated: boolean;
  email: string;
  username?: string;
  role: string;
  id?: string;
  minecraftUuid?: string;
  minecraftUsername?: string;
  language?: string;
  dateFormat?: string;
  permissions: string[];
  isSuperAdmin: boolean;
}

export interface PublicSettings {
  serverExists: boolean;
  serverDisplayName: string;
  panelIconUrl?: string;
  homepageIconUrl?: string;
  defaultLanguage: string;
  ticketForms?: Record<string, TicketForm>;
}

export interface DurationDetail {
  value: number;
  unit: string; // "minutes" | "hours" | "days"
  type: string; // "mute" | "permanent_mute" | "ban" | "permanent_ban" | "kick" | "warn" | "blacklist"
}

export interface OffenseLevelDurations {
  first?: DurationDetail;
  medium?: DurationDetail;
  habitual?: DurationDetail;
}

export interface PunishmentDurations {
  low?: OffenseLevelDurations;
  regular?: OffenseLevelDurations;
  severe?: OffenseLevelDurations;
}

export interface PunishmentPoints {
  low: number;
  regular: number;
  severe: number;
}

export interface PunishmentType {
  id: number;
  ordinal: number;
  name: string;
  category: 'Administrative' | 'Social' | 'Gameplay' | string;
  customizable?: boolean;
  isCustomizable?: boolean;
  appealable?: boolean;
  canBeAltBlocking?: boolean;
  canBeStatWiping?: boolean;
  singleSeverityPunishment?: boolean;
  singleSeverityDurations?: OffenseLevelDurations;
  singleSeverityPoints?: number;
  permanentUntilSkinChange?: boolean;
  permanentUntilUsernameChange?: boolean;
  staffDescription?: string;
  playerDescription?: string;
  durations?: PunishmentDurations;
  points?: PunishmentPoints;
  customPoints?: number;
}

export interface CommandCenterResponse {
  kpis: {
    onlinePlayers: number;
    totalPlayers: number;
    openChatReports: number;
    openGameReports: number;
    openAppeals: number;
    openOtherTickets: number;
    totalOpenReports: number;
    activeBans: number;
    activeMutes: number;
    aiFlagsToday: number;
    staffActiveCount: number;
  };
  period: string;
  activitySeries: Array<{
    bucket: string;
    label: string;
    timestamp: number;
    punishments: number;
    reports: number;
  }>;
  onlinePlayers: Array<{
    uuid: string;
    username: string;
    server: string;
    country?: string;
    loginTime?: number;
    playtimeSec?: number;
  }>;
  liveFeed: Array<{
    id: string;
    kind: 'report' | 'punishment' | 'audit' | string;
    subType: string;
    title: string;
    subtitle: string;
    actor: string;
    targetName?: string;
    targetUuid?: string;
    ticketId?: string;
    punishmentId?: string;
    severity?: string;
    aiConfidence?: number;
    timestamp: number;
  }>;
  staffLeaderboard: Array<{
    name: string;
    punishments: number;
    resolvedTickets: number;
    totalActions: number;
  }>;
}

export interface SpotlightItem {
  kind: 'player' | 'ticket' | 'punishment';
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  route: string;
  uuid?: string;
}

export interface DirectoryPlayerCard {
  uuid: string;
  username: string;
  online: boolean;
  lastServer: string;
  firstSeen: number;
  lastSeen: number;
  totalPlaytimeSeconds: number;
  country: string;
  proxy: boolean;
  hosting: boolean;
  socialRisk: string;
  socialPoints: number;
  gameplayRisk: string;
  gameplayPoints: number;
  activeBan: boolean;
  activeMute: boolean;
  totalPunishments: number;
  altCount: number;
  knownUsernames: string[];
}

export interface PlayerDetail {
  id: string;
  minecraftUuid: string;
  username: string;
  online?: boolean;
  isOnline?: boolean;
  lastServer?: string;
  firstSeen?: number | string;
  lastSeen?: number | string;
  lastLogin?: number | string;
  totalPlaytimeSeconds?: number | string;
  status?: {
    social: string;
    gameplay: string;
    socialPoints?: number;
    gameplayPoints?: number;
  };
  usernames?: Array<{ username: string; date: number | string }>;
  notes?: Array<{
    id: string;
    text: string;
    date: number | string;
    issuerName?: string;
    issuerId?: string;
  }>;
  ipAddresses?: Array<{
    ipAddress: string;
    country?: string;
    region?: string;
    asn?: string;
    proxy?: boolean;
    hosting?: boolean;
    firstLogin?: number | string;
    logins?: Array<number | string>;
  }>;
  punishments?: PlayerPunishment[];
  linkedAccounts?: string[];
  data?: Record<string, unknown>;
}

export interface PlayerPunishment {
  id: string;
  typeOrdinal: number;
  typeName?: string;
  type?: string;
  issuerName?: string;
  issuerId?: string;
  issued?: number | string;
  started?: number | string;
  expires?: number | string;
  effectiveExpiry?: number | string;
  duration?: number | string;
  active?: boolean;
  pardoned?: boolean;
  unstarted?: boolean;
  reason?: string;
  severity?: string;
  offenseLevel?: string;
  enforcementCategory?: string;
  points?: number;
  notes?: Array<{ id: string; text: string; date: number | string; issuerName?: string }>;
  evidence?: Array<{
    text?: string;
    url?: string;
    type?: string;
    uploadedBy?: string;
    uploadedAt?: number | string;
    fileName?: string;
  }>;
  modifications?: Array<{
    id: string;
    type: string;
    date: number | string;
    issuerName?: string;
    reason?: string;
    effectiveDuration?: number | string;
  }>;
  attachedTicketIds?: string[];
  data?: Record<string, unknown>;
}

export interface LedgerPunishmentItem {
  id: string;
  playerUuid: string;
  playerUsername: string;
  typeOrdinal: number;
  typeName: string;
  category: string;
  enforcementCategory: string;
  severity: string;
  offenseLevel: string;
  reason: string;
  issuerName: string;
  issuerId: string;
  issuedAt: number;
  startedAt?: number;
  expiresAt?: number;
  durationMs?: number;
  durationFormatted: string;
  permanent: boolean;
  lifecycleStatus: 'active' | 'unstarted' | 'expired' | 'pardoned' | 'instant';
  pardoned: boolean;
  pardonedBy?: string;
  pardonedAt?: number;
  pardonReason?: string;
  points: number;
  blockAlts: boolean;
  wipeStats: boolean;
  silent: boolean;
  aiGenerated: boolean;
  evidence: Array<{
    text?: string;
    url?: string;
    type: string;
    uploadedBy?: string;
    uploadedAt: number;
    fileName?: string;
  }>;
  notes: Array<{
    id: string;
    text: string;
    date: number;
    issuerName?: string;
  }>;
  modifications: Array<{
    id: string;
    type: string;
    date: number;
    issuerName?: string;
    reason: string;
    effectiveDuration?: number;
  }>;
  attachedTicketIds: string[];
}

export interface AIAnalysisResult {
  context?: { sender: string; content: string; timestamp: number }[];
  analysis?: string;
  confidence?: number;
  analyzedAt?: number;
  severity?: string;
  flaggedMessageIndices?: number[];
  recommendedPunishmentName?: string;
  recommendedCategory?: string;
  recommendedReason?: string;
  mode?: 'llm' | 'heuristic' | string;
  suggestedAction?: {
    punishmentTypeId: number;
    severity?: string;
  };
  wasAppliedAutomatically?: boolean;
  dismissed?: boolean;
}

export interface TriageTicket {
  id: string;
  serverId: string;
  type: 'chat' | 'player' | 'appeal' | 'support' | 'bug' | 'application' | string;
  subject: string;
  status: 'open' | 'closed' | 'unfinished' | string;
  creatorUuid: string;
  creatorName: string;
  creatorAvatar?: string;
  reportedPlayer: string;
  reportedPlayerUuid: string;
  punishmentId?: string;
  tags: string[];
  replies: Array<{
    id: string;
    name: string;
    content: string;
    type: string;
    created: number;
    staff: boolean;
    action?: string;
    avatar?: string;
  }>;
  notes: Array<{
    id: string;
    text: string;
    issuerName: string;
    avatar?: string;
    date: number;
  }>;
  chatMessages?: Array<{
    content: string;
    timestamp: number;
    sender?: string;
  }>;
  formData?: Record<string, unknown>;
  data?: Record<string, unknown>;
  locked: boolean;
  priority: 'low' | 'normal' | 'high' | string;
  assignedTo: string[];
  appealWorkflowStatus?: string;
  aiAnalysis?: AIAnalysisResult;
  created: number;
  updatedAt: number;
}

export interface TerminalLogEntry {
  id: string;
  kind: 'chat' | 'command' | 'audit';
  uuid?: string;
  username: string;
  content: string;
  serverName?: string;
  level?: string;
  timestamp: number;
}

export interface TicketLabel {
  id: string;
  name: string;
  color: string;
  description?: string;
}

export interface QuickResponseAction {
  id: string;
  name: string;
  message: string;
  closeTicket?: boolean;
  showPunishment?: boolean;
  appealAction?: string;
  order?: number;
}

export interface QuickResponseCategory {
  id: string;
  name: string;
  ticketTypes: string[];
  order?: number;
  actions: QuickResponseAction[];
}

export interface FormField {
  id: string;
  type: string;
  label: string;
  description?: string;
  required?: boolean;
  options?: string[];
  order?: number;
  sectionId?: string;
}

export interface FormSection {
  id: string;
  title: string;
  description?: string;
  order?: number;
  hideByDefault?: boolean;
}

export interface TicketForm {
  requireEmail?: boolean;
  requireEmailAuth?: boolean;
  allowEmailNotifications?: boolean;
  fields: FormField[];
  sections: FormSection[];
}

export interface StaffMember {
  id: string;
  email: string;
  username: string;
  role: string;
  roleId?: string;
  status: string;
  assignedMinecraftUuid?: string;
  assignedMinecraftUsername?: string;
  createdAt?: number | string;
  lastSeen?: number | string;
}

export interface StaffRole {
  id: string;
  name: string;
  description: string;
  permissions: string[];
  order?: number;
  isDefault?: boolean;
  userCount?: number;
}

export interface PermissionDef {
  id: string;
  name: string;
  description: string;
  category: string;
  parentId?: string;
}
