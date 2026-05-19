import { Type } from 'class-transformer';
import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class RtpReportQueryDto {
  @IsISO8601({ strict: true })
  public from: string;

  @IsISO8601({ strict: true })
  public to: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  public page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  public page_size?: number;

  @IsOptional()
  @IsString()
  public currency?: string;
}
