import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { parseRevisionPayload, reviseTrip } from "@/lib/ai/planner";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const payload = parseRevisionPayload(await request.json());
    const itinerary = await reviseTrip(payload);

    return NextResponse.json({
      tripId: payload.tripId,
      itinerary,
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          error: error.issues[0]?.message ?? "请求参数不合法",
        },
        { status: 400 },
      );
    }

    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "修改行程失败，请稍后重试",
      },
      { status: 500 },
    );
  }
}
