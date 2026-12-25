import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import { revokeAllUserSessions } from '@/features/authentication/services/session';
import { NotificationService } from '@/lib/services/NotificationService';

export async function DELETE() {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const result = await revokeAllUserSessions(session.user.id);

    // Best-effort security alert notification (must not mask completed revocation)
    try {
      await NotificationService.sendSecurityAlert(
        session.user.id,
        'Global Sign Out',
        'You have been signed out of all active devices for security reasons.'
      );
    } catch (notifyError) {
      console.warn(
        'Security notification failed after global sign-out:',
        notifyError instanceof Error ? notifyError.message : notifyError
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Signed out from all devices successfully',
      revokedSessions: result.revokedSessions,
    });
  } catch (error) {
    console.error('Error signing out from all devices:', error);
    return NextResponse.json(
      { error: 'Failed to sign out from all devices' },
      { status: 500 }
    );
  }
}
