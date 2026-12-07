import type { User } from '../types';

export interface PersonalProfileData {
  fullName: string;
  position: string;
  department: string;
  departmentHead: string;
  phone: string;
  officialEmail: string;
}

export const PERSONAL_PROFILE_UPDATED_EVENT = 'ctump:personal-profile-updated';

const getLegacyProfileStorageKey = (user?: User | null): string => {
  const identity = (user?.email || user?.id || 'default').trim().toLowerCase();
  return `ctump_personal_profile:${identity}`;
};

export const clearLegacyLocalProfile = (user?: User | null): void => {
  if (typeof window === 'undefined' || !user) return;
  try {
    window.localStorage.removeItem(getLegacyProfileStorageKey(user));
  } catch {
    // ignore storage errors
  }
};

export const getDefaultPersonalProfile = (user?: User | null): PersonalProfileData => {
  const fallbackOfficialEmail =
    user?.officialEmail ||
    (user?.email && user.email.toLowerCase().endsWith('@ctump.edu.vn') ? user.email : '');

  return {
    fullName: (user?.name || '').trim(),
    position: (user?.title || '').trim(),
    department: (user?.department || '').trim(),
    departmentHead: (user?.departmentHead || '').trim(),
    phone: (user?.phone || '').trim(),
    officialEmail: (fallbackOfficialEmail || '').trim(),
  };
};

export const loadPersonalProfile = (user?: User | null): PersonalProfileData | null => {
  if (!user) return null;
  const profile = getDefaultPersonalProfile(user);
  const hasAny =
    profile.fullName ||
    profile.position ||
    profile.department ||
    profile.departmentHead ||
    profile.phone ||
    profile.officialEmail;
  return hasAny ? profile : null;
};

export const notifyPersonalProfileUpdated = (
  user: User | null | undefined,
  data: PersonalProfileData
): PersonalProfileData => {
  const normalized: PersonalProfileData = {
    fullName: (data.fullName || '').trim(),
    position: (data.position || '').trim(),
    department: (data.department || '').trim(),
    departmentHead: (data.departmentHead || '').trim(),
    phone: (data.phone || '').trim(),
    officialEmail: (data.officialEmail || '').trim(),
  };
  clearLegacyLocalProfile(user);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(PERSONAL_PROFILE_UPDATED_EVENT, {
        detail: { userId: user?.id, data: normalized },
      })
    );
  }
  return normalized;
};

export const hasSavedPersonalProfile = (user?: User | null): boolean => {
  return Boolean(loadPersonalProfile(user));
};
