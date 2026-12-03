import {
  IsString,
  IsOptional,
  IsUUID,
  IsDateString,
  IsInt,
  IsBoolean,
  Min,
} from 'class-validator';

export class CreateComplianceDto {
  @IsUUID()
  client_id: string;

  @IsOptional()
  @IsUUID()
  project_id?: string;

  @IsString()
  compliance_type: string;

  @IsOptional()
  @IsString()
  certificate_name?: string;

  @IsOptional()
  @IsString()
  reference_number?: string;

  @IsOptional()
  @IsString()
  issuing_authority?: string;

  @IsOptional()
  @IsDateString()
  issue_date?: string;

  @IsOptional()
  @IsDateString()
  expiry_date?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  renewal_cycle_days?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  notification_lead_days?: number;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  is_historical?: boolean;

  @IsOptional()
  @IsString()
  status?: string;
}
