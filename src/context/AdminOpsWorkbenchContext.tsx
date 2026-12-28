import React, { createContext, useContext } from 'react';

export interface AdminOpsProviderWalletState {
  provider_id: string;
  provider_name: string;
  balance: number | null;
  currency: string;
  reachable: boolean;
  status: string;
  http_code?: number | null;
  latency_ms?: number;
  checked_at: string | null;
  error?: string | null;
  loading?: boolean;
}

export interface AdminOpsWorkbenchContextValue {
  active: boolean;
  opsBalance: number;
  refreshOpsWallet: (nextBalance?: number) => void;
  theGreenDomeWallet?: AdminOpsProviderWalletState;
  refreshTheGreenDomeWallet?: () => Promise<void> | void;
}

const AdminOpsWorkbenchContext = createContext<AdminOpsWorkbenchContextValue | null>(null);

export const AdminOpsWorkbenchProvider: React.FC<{
  value: AdminOpsWorkbenchContextValue;
  children: React.ReactNode;
}> = ({ value, children }) => {
  return (
    <AdminOpsWorkbenchContext.Provider value={value}>
      {children}
    </AdminOpsWorkbenchContext.Provider>
  );
};

export function useAdminOpsWorkbench(): AdminOpsWorkbenchContextValue | null {
  return useContext(AdminOpsWorkbenchContext);
}
