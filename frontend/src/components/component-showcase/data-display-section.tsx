"use client";

import { Avatar, Badge, Card, Chip } from "@heroui/react";
import { Block, Row } from "./helpers";

export function DataDisplaySection() {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Block title="Avatar">
        <Row>
          <Avatar>
            <Avatar.Image src="https://i.pravatar.cc/150?img=12" alt="User" />
            <Avatar.Fallback>JD</Avatar.Fallback>
          </Avatar>
          <Avatar>
            <Avatar.Fallback>AB</Avatar.Fallback>
          </Avatar>
        </Row>
      </Block>
      <Block title="Badge">
        <Row>
          <Badge.Anchor>
            <Avatar>
              <Avatar.Fallback>M</Avatar.Fallback>
            </Avatar>
            <Badge color="danger" size="sm">
              3
            </Badge>
          </Badge.Anchor>
        </Row>
      </Block>
      <Block title="Chips">
        <Row>
          <Chip color="default">Default</Chip>
          <Chip color="accent">Accent</Chip>
          <Chip color="success">Success</Chip>
          <Chip color="warning">Warning</Chip>
          <Chip color="danger">Danger</Chip>
        </Row>
      </Block>
      <Block title="Card">
        <Card className="p-5">
          <Card.Header>
            <Card.Title>Weekly summary</Card.Title>
            <Card.Description>Your activity at a glance.</Card.Description>
          </Card.Header>
          <Card.Content className="pt-3 text-sm text-muted">
            12 tasks completed, 3 in progress.
          </Card.Content>
        </Card>
      </Block>
    </div>
  );
}
