export type Pace = "relaxed" | "balanced" | "packed";

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type TripRequest = {
  origin?: string;
  destination: string;
  startDate: string;
  endDate: string;
  budgetCny?: number;
  travelers: {
    adults: number;
    children: number;
  };
  styles: string[];
  pace: Pace;
  mustInclude: string[];
  avoid: string[];
  notes?: string;
};

export type DayPlan = {
  day: number;
  date: string;
  theme: string;
  morning: string[];
  afternoon: string[];
  evening: string[];
  meals: string[];
  transport: string[];
  estimatedCost: string;
};

export type Itinerary = {
  version: number;
  title: string;
  tripSummary: {
    destination: string;
    totalDays: number;
    travelStyle: string[];
    pace: string;
  };
  dailyPlans: DayPlan[];
  budget: {
    totalEstimate: string;
    accommodation: string;
    transport: string;
    food: string;
    tickets: string;
    miscellaneous: string;
  };
  tips: string[];
  assumptions: string[];
};

export type PlanResponse = {
  tripId: string;
  itinerary: Itinerary;
};

export type RevisionRequest = {
  tripId?: string;
  userInstruction: string;
  currentItinerary: Itinerary;
  history?: ChatMessage[];
};

export const DEFAULT_TRIP_REQUEST: TripRequest = {
  origin: "上海",
  destination: "东京",
  startDate: "2026-07-10",
  endDate: "2026-07-14",
  budgetCny: 8000,
  travelers: {
    adults: 2,
    children: 0,
  },
  styles: ["美食", "购物", "citywalk"],
  pace: "balanced",
  mustInclude: ["迪士尼海洋"],
  avoid: ["红眼航班"],
  notes: "第一次去东京，想轻松一点。",
};

export const PACE_LABELS: Record<Pace, string> = {
  relaxed: "慢节奏",
  balanced: "平衡",
  packed: "高密度",
};
