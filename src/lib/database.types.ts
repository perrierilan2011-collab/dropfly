export interface ProfileRow {
  id: string;
  discord_id: string | null;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  show_display_name: boolean;
  preferences: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface ShareRow {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  is_active: boolean;
  has_password: boolean;
  expires_at: string | null;
  download_count: number;
  last_online_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ShareFileRow {
  id: string;
  share_id: string;
  name: string;
  relative_path: string | null;
  size_bytes: number;
  mime_type: string | null;
  position: number;
  created_at: string;
}

export interface ShareWithFiles extends ShareRow {
  share_files: ShareFileRow[];
}

export interface PublicShareFile {
  id: string;
  name: string;
  relative_path: string | null;
  size_bytes: number;
  mime_type: string | null;
  position: number;
}

export interface PublicShare {
  id: string;
  name: string;
  slug: string;
  created_at: string;
  expires_at: string | null;
  is_active: boolean;
  expired: boolean;
  download_count: number;
  file_count: number;
  total_size: number;
  requires_password: boolean;
  locked: boolean;
  owner: {
    display_name: string;
    avatar_url: string | null;
  };
  files: PublicShareFile[];
}

export interface DownloadRow {
  id: string;
  share_id: string;
  file_id: string | null;
  file_name: string;
  size_bytes: number;
  transfer_key: string;
  completed: boolean;
  created_at: string;
  shares?: { name: string; slug: string } | null;
}

export type ShareStatus = "online" | "offline" | "checking" | "unavailable";

export interface CreateShareFileInput {
  id: string;
  name: string;
  relative_path: string | null;
  size_bytes: number;
  mime_type: string | null;
}
