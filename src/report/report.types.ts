export interface RtpUserRow {
  currency: string;
  rolled_back_bet: number;
  rolled_back_win: number;
  rounds: number;
  rtp: number | null;
  total_bet: number;
  total_win: number;
  user_id: string;
}

export interface RtpUsersReportResponse {
  from: string;
  items: RtpUserRow[];
  page: number;
  page_size: number;
  to: string;
  total_items: number;
}

export interface RtpCasinoReportResponse {
  currency: string | null;
  from: string;
  rolled_back_bet: number;
  rolled_back_win: number;
  rounds: number;
  rtp: number | null;
  to: string;
  total_bet: number;
  total_win: number;
}

export interface RawReportRow {
  currency: string | null;
  rolled_back_bet: string;
  rolled_back_win: string;
  rounds: string;
  total_bet: string;
  total_win: string;
  user_id?: string;
}

export interface PerUserReportQueryInput {
  currency: string | null;
  from: Date;
  limit: number;
  offset: number;
  to: Date;
}

export interface CasinoReportQueryInput {
  currency: string | null;
  from: Date;
  to: Date;
}
