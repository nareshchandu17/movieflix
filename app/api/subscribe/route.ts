import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/features/authentication/services/auth';
import connectDB from '@/lib/db';
import Plan from '@/features/payments/models/Plan';
import PaymentAttempt from '@/features/payments/models/PaymentAttempt';
import User from '@/features/authentication/models/User';

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized',
        },
        { status: 401 }
      );
    }

    const { planId } = await req.json();

    if (!planId || typeof planId !== 'string') {
      return NextResponse.json(
        {
          success: false,
          error: 'Plan ID is required',
        },
        { status: 400 }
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
          error: 'Unauthorized',
        },
        { status: 401 }
      );
    }

    const plan = await Plan.findById(planId);
    if (!plan) {
      return NextResponse.json(
        {
          success: false,
          error: 'Plan not found',
        },
        { status: 404 }
      );
    }

    const paymentAttempt = await PaymentAttempt.create({
      userId: session.user.id,
      planId,
      amount: plan.price,
      currency: plan.currency,
      status: 'PENDING',
      transactionId: `pay_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`,
    });

    return NextResponse.json({
      success: true,
      paymentId: paymentAttempt._id,
      amount: plan.price,
      status: 'PENDING',
      message: 'Payment initiated. Complete payment to activate subscription.',
    });
  } catch (error) {
    console.error('Subscription creation failed:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to create subscription',
      },
      { status: 500 }
    );
  }
}
