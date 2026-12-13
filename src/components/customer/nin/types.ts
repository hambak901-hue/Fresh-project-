export type IdentityHubCategory =
  | 'overview'
  | 'nin_verify'
  | 'bvn_verify'
  | 'nin_mod'
  | 'bvn_mod'
  | 'enrolment'
  | 'additional'
  | 'history';

export type IdentityNinSearchType = 'nin_v1' | 'phone_v1' | 'demo_v1' | 'vnin_verification';
export type IdentityBvnSearchMode = 'bvn_number' | 'bvn_retrieval';

export interface IdentityNavSelection {
  category?: IdentityHubCategory;
  dedicatedService?: string | null;
  ninSearchType?: IdentityNinSearchType;
  bvnSearchMode?: IdentityBvnSearchMode;
  modServiceKey?: string | null;
  historyTab?: 'instant' | 'nin_mod' | 'bvn_mod' | 'enrolment' | 'additional';
}

export interface WalletOverviewSummary {
  totalSpent?: number;
  totalFunded?: number;
  bankDetails?: {
    accountName?: string;
    bank?: string;
    accountNumber?: string;
  };
}
