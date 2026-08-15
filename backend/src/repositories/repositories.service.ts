import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Repository as RepoEntity } from '../entities/repository.entity';

@Injectable()
export class RepositoriesService {
  constructor(
    @InjectRepository(RepoEntity)
    private readonly repositoryRepo: Repository<RepoEntity>,
  ) {}

  async findAllByUser(userId: string): Promise<RepoEntity[]> {
    return this.repositoryRepo.find({
      where: {
        gitAccount: { userId },
      },
      relations: { gitAccount: true },
      order: { starsCount: 'DESC', fullName: 'ASC' },
    });
  }
}
