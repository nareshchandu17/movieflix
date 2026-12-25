/**
 * @file cookie-utils.ts
 * @description Core cookie utilities for MovieFlix profile state.
 */

import { NextResponse } from 'next/server';
import { PROFILE_STATE_COOKIE_NAME } from '@/lib/profile-cookie';

export function clearProfileCookie(response?: NextResponse) {
  const res = response || NextResponse.next();
  res.cookies.delete('mf_active_profile');
  res.cookies.delete('mf_profile_secure');
  res.cookies.delete('mf_profile_kids');
  res.cookies.delete(PROFILE_STATE_COOKIE_NAME);
  return res;
}

export function setProfileCookie(profileId: string, response?: NextResponse) {
  const res = response || NextResponse.next();
  res.cookies.set('mf_active_profile', profileId, {
    maxAge: 7 * 24 * 60 * 60, // 7 days
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
  });
  return res;
}
