import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/features/authentication/services/auth";
import { Invoice } from "@/features/payments/models/Invoice";
import Payment from "@/features/payments/models/Payment";
import { PLANS } from "@/features/payments/types/payment";
import connectDB from "@/lib/db";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await connectDB();
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const { id } = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) {
      return NextResponse.json({ error: "INVOICE_NOT_FOUND" }, { status: 404 });
    }

    const headers = {
      "Content-Disposition": `attachment; filename="movieflix-invoice-${id}.json"`,
      "Cache-Control": "private, no-store",
    };

    const invoice = await Invoice.findOne({
      _id: id,
      userId: session.user.id,
    }).lean();

    if (invoice) {
      return NextResponse.json(
        {
          success: true,
          invoice: {
            id: String(invoice._id),
            amount: invoice.amount,
            currency: "INR",
            plan: invoice.plan,
            date: invoice.date,
            transactionId: invoice.transactionId,
          },
        },
        { headers }
      );
    }

    // Billing history is sourced from Payment documents. Resolve the same user-scoped ID
    // when no separate Invoice document exists for a captured transaction.
    const payment = await Payment.findOne({
      _id: id,
      userId: session.user.id,
      status: "captured",
    }).lean();

    if (!payment) {
      return NextResponse.json({ error: "INVOICE_NOT_FOUND" }, { status: 404 });
    }

    const plan = PLANS.find((item) => item.id === payment.planId);
    return NextResponse.json(
      {
        success: true,
        invoice: {
          id: String(payment._id),
          amount: payment.amount / 100,
          currency: payment.currency || "INR",
          plan: plan?.name || payment.planId,
          billingCycle: payment.billingCycle,
          date: payment.createdAt,
          transactionId: payment.razorpayPaymentId || payment.razorpayOrderId,
          status: payment.status,
        },
      },
      { headers }
    );
  } catch (error) {
    console.error("Invoice download error:", error);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}
