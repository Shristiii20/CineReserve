# 🎬 CineReserve

A full-stack cinema management and movie ticket booking platform designed for independent theatre operators and moviegoers.

CineReserve integrates movie discovery, theatre management, show scheduling and seat inventory management into a single platform.

> 🚧 Currently under active development.

## 🛠️ Tech Stack

- **Frontend:** HTML, CSS, JavaScript, EJS
- **Backend:** Node.js, Express.js
- **Database:** PostgreSQL
- **Authentication:** JWT, bcrypt, HTTP-only cookies
- **Tools:** Git, Postman, Nodemailer

## ✨ Implemented Features

- Role-based authentication for customers, theatre owners and administrators
- JWT authentication with refresh token rotation and reuse detection
- Email verification and password recovery
- Movie catalogue with search, filtering and pagination
- Ratings, reviews and personalized watchlists
- Admin dashboard with movie management and theatre approvals
- Custom theatre seating layouts with accessibility support
- Show scheduling with overlap detection and cleaning buffers
- Transactional seat inventory generation
- Database-level concurrency control and audit logging

## 🚀 Upcoming Features

- Interactive seat selection and concurrent reservations
- Redis-backed reservation expiry
- Real-time seat updates using Socket.IO
- Unified online and box-office booking
- Intelligent seat recommendations using sliding windows and heaps
- Payment integration, refunds and QR tickets
- Dynamic pricing and revenue analytics
- Docker deployment and performance testing

## ⚙️ Local Setup

1. Clone the repository

   git clone https://github.com/Shristiii20/CineReserve.git
   cd CineReserve

2. Install dependencies

   npm ci

3. Create a PostgreSQL database named `cinereserve` and configure `.env` using `.env.example`.

4. Initialize the database and start the server

   npm run migrate
   npm run seed
   npm run dev

5. Open http://localhost:3000

## 🧪 Concurrency Testing

The scheduling engine uses PostgreSQL exclusion constraints to prevent overlapping shows on the same screen.

Run the scheduling concurrency test:

    node tests/concurrency/schedule-race.js

## 👩‍💻 Author

**Shristi**   
[GitHub](https://github.com/Shristiii20)
