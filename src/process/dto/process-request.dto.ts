import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export enum ProcessActionType {
  Bet = 'bet',
  Win = 'win',
  Rollback = 'rollback',
}

export class ProcessActionDto {
  @ApiProperty({
    enum: ProcessActionType,
    description: 'Type of action: bet, win, or rollback',
    example: 'bet',
  })
  @IsEnum(ProcessActionType)
  public action: ProcessActionType;

  @ApiProperty({
    description: 'UUID v4 identifier for the action',
    format: 'uuid',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsUUID('4')
  public action_id: string;

  @ApiProperty({
    description: 'Amount in cents for bet/win actions (required for bet/win)',
    type: 'integer',
    minimum: 1,
    required: false,
    example: 1000,
  })
  @ValidateIf(
    (dto: ProcessActionDto) =>
      dto.action === ProcessActionType.Bet ||
      dto.action === ProcessActionType.Win,
  )
  @Type(() => Number)
  @IsInt()
  @Min(1)
  public amount?: number;

  @ApiProperty({
    description:
      'UUID v4 of the original action to rollback (required for rollback)',
    format: 'uuid',
    required: false,
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @ValidateIf(
    (dto: ProcessActionDto) => dto.action === ProcessActionType.Rollback,
  )
  @IsUUID('4')
  public original_action_id?: string;
}

export class ProcessRequestDto {
  @ApiProperty({
    description: 'Player user ID',
    example: 'player_123',
  })
  @IsString()
  public user_id: string;

  @ApiProperty({
    description: 'Currency code (e.g., USD, EUR)',
    example: 'USD',
  })
  @IsString()
  public currency: string;

  @ApiProperty({
    description: 'Game identifier',
    example: 'slots_game_1',
  })
  @IsString()
  public game: string;

  @ApiProperty({
    description: 'Game round ID (required if actions array is populated)',
    required: false,
    example: 'round_12345',
  })
  @ValidateIf(
    (dto: ProcessRequestDto) =>
      Array.isArray(dto.actions) && dto.actions.length > 0,
  )
  @IsString()
  public game_id?: string;

  @ApiProperty({
    description: 'Whether the game round is finished',
    type: 'boolean',
    required: false,
    example: false,
  })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  public finished?: boolean;

  @ApiProperty({
    description: 'Array of actions to process (bets, wins, rollbacks)',
    type: [ProcessActionDto],
    required: false,
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProcessActionDto)
  public actions?: ProcessActionDto[];
}
