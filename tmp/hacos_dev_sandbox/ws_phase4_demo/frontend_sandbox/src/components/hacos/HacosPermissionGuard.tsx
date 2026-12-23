/**
 * @file src/components/hacos/HacosPermissionGuard.tsx
 */

import React from 'react';
import type { HacosActorContext } from '../../types/hacos';
import { hasHacosPermission } from '../../lib/hacos/permissions';
import { HacosAccessDeniedView } from './HacosStateViews';

interface HacosPermissionGuardProps {
  actor: HacosActorContext;
  permission: string;
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

export function HacosPermissionGuard({
  actor,
  permission,
  children,
  fallback,
}: HacosPermissionGuardProps) {
  if (!hasHacosPermission(actor, permission)) {
    return (
      <>
        {fallback ?? (
          <HacosAccessDeniedView
            title="Restricted Governance Section"
            message={`Your current governance role (${actor.hacos_role}) does not include '${permission}'.`}
          />
        )}
      </>
    );
  }
  return <>{children}</>;
}
