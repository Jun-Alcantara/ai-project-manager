import type { ShareRole } from '../entities/document-share.entity';

/**
 * How much a member may do with a document or folder. `owner` is the creator
 * (full access, including delete and share management); `edit` and `view` are
 * what sharing grants — delete is never shareable.
 */
export type DocumentAccessLevel = 'owner' | 'edit' | 'view';
export type FolderAccessLevel = 'owner' | 'edit' | 'view';

export interface OwnerView {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  /** Hex background for the initials avatar; null until one is drawn. */
  avatarColor: string | null;
}

export interface ShareView {
  id: string;
  userId: string;
  role: ShareRole;
  user: OwnerView;
}
