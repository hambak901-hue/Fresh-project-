import React, { createContext, useContext } from 'react';

export interface AdminOpsWorkbenchContextValue {
  active: boolean;
  opsBalance: number;
  refreshOpsWallet: (nextBalance?: number) => void;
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
