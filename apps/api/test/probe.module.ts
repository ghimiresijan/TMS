import { Controller, Get, Module } from '@nestjs/common';
import { BranchScoped, CurrentBranch } from '../src/common/branch-context';

/** Test-only endpoint standing in for the branch-scoped business endpoints of later phases (orders, POS...). */
@Controller('probe')
class ProbeController {
  @Get('branch') @BranchScoped() branch(@CurrentBranch() branchId: string) { return { branchId }; }
}
@Module({ controllers: [ProbeController] })
export class ProbeModule {}
