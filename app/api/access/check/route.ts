import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import Subscription from '@/features/payments/models/Subscription';
import User from '@/features/authentication/models/User';
import { PLANS } from '@/features/payments/types/payment';

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        {
          success: false,
          hasAccess: false,
          reason: 'Not authenticated',
        },
        { status: 401 }
      );
    }

    await connectDB();

    const user = (await User.findById(session.user.id)
      .select('isActive')
      .lean()) as any;
    if (!user || user.isActive === false) {
      return NextResponse.json(
        {
          success: false,
          hasAccess: false,
          reason: 'Account inactive or not found',
        },
        { status: 401 }
      );
    }

    const subscription = (await Subscription.findOne({
      userId: session.user.id,
      status: 'active',
    }).lean()) as any;

    if (!subscription) {
      return NextResponse.json({
        success: false,
        hasAccess: false,
        reason: 'No active subscription',
        requiredPlan: 'BASIC',
      });
    }

    const plan = PLANS.find((p) => p.id === subscription.planId);
    const planName = (plan?.name || String(subscription.planId || '')).toUpperCase();

    const featureFlags = plan?.features
      ? Object.entries(plan.features)
          .filter(([, enabled]) => Boolean(enabled))
          .map(([key]) => key)
      : [];

    const accessPolicy = {
      plan: planName,
      hasAccess: true,
      allowedFeatures: featureFlags,
      restrictedFeatures: [] as string[],
      expiresAt: subscription.currentPeriodEnd,
    };

    if (planName === 'BASIC') {
      accessPolicy.restrictedFeatures = ['watchParty', 'aiFeatures'];
      accessPolicy.allowedFeatures = ['trailers', 'basicContent'];
    }

    return NextResponse.json({
      success: true,
      access: accessPolicy,
    });
  } catch (error) {
    console.error('Access check failed:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to check access',
      },
      { status: 500 }
    );
  }
}
