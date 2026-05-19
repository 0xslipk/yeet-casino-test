import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RtpReportQueryDto } from './dto/rtp-report-query.dto';
import { ReportService } from './report.service';
import {
  RtpCasinoReportResponse,
  RtpUsersReportResponse,
} from './report.types';

@Controller('aggregator/takehome/report')
@ApiTags('Aggregator')
export class ReportController {
  constructor(private readonly reportService: ReportService) {}

  @Get('casino')
  @ApiOperation({ summary: 'Get casino-wide RTP summary for a time window.' })
  public getCasinoReport(
    @Query() query: RtpReportQueryDto,
  ): Promise<RtpCasinoReportResponse> {
    return this.reportService.getCasinoReport(query);
  }

  @Get('users')
  @ApiOperation({ summary: 'Get per-user RTP report for a time window.' })
  public getUsersReport(
    @Query() query: RtpReportQueryDto,
  ): Promise<RtpUsersReportResponse> {
    return this.reportService.getUsersReport(query);
  }
}
